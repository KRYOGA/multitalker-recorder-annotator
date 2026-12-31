import { Prisma, RecordingStatus } from "@prisma/client";
import { parse } from "csv-parse/sync";
import { prisma } from "./prisma";

export const MAX_THEMES_PER_TEAM = 12;
const EXPECTED_CSV_HEADERS = [
  ["team", "order", "title", "pro", "con"],
  ["team", "order", "title", "pro", "con", "description"],
  ["team", "order", "title", "description"],
] as const;

export type ThemeItemStatus = "COMPLETED" | "BOOKED" | "RETRY" | "PENDING";

export interface ThemeItem {
  kind: "topic" | "pending";
  id: string;
  order: number;
  title: string;
  description: string;
  pro: string;
  con: string;
  status: ThemeItemStatus;
  recordingId?: string;
  sessionNumber?: number | null;
  position?: number;
}

export interface TeamThemeSummary {
  id: string;
  name: string;
  color: string;
  completedCount: number;
  bookedCount: number;
  retryCount: number;
  pendingCount: number;
  totalCount: number;
  items: ThemeItem[];
}

export interface ThemesOverview {
  teams: TeamThemeSummary[];
  summary: {
    total: number;
    completed: number;
    booked: number;
    retry: number;
    pending: number;
  };
}

export interface ParsedCsvThemeRow {
  team: string;
  order: number;
  title: string;
  description: string;
  pro: string;
  con: string;
  lineNumber: number;
}

export class ThemeError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "ThemeError";
    this.status = status;
  }
}

export function normalizeThemeTitle(title: string): string {
  return title.trim();
}

export function deriveTopicStatus(recording: {
  status: RecordingStatus;
  attempts: Array<{ success: boolean }>;
}): Exclude<ThemeItemStatus, "PENDING"> {
  if (recording.attempts.some((a) => a.success)) {
    return "COMPLETED";
  }
  if (recording.status === "CONFIRMED") {
    return "BOOKED";
  }
  if (recording.status === "DRAFT" && recording.attempts.length > 0) {
    return "RETRY";
  }
  return "BOOKED";
}

export function parseThemesCsv(csv: string): ParsedCsvThemeRow[] {
  let records: string[][];
  try {
    records = parse(csv, {
      bom: true,
      columns: false,
      skip_empty_lines: true,
      relax_column_count: false,
    }) as string[][];
  } catch {
    throw new ThemeError(
      "CSVの形式が不正です。team,order,title,pro,con（または description を含む形式）で指定してください。",
      400,
    );
  }

  if (records.length === 0) {
    throw new ThemeError(
      "CSVヘッダーは team,order,title,pro,con の形式にしてください。",
      400,
    );
  }

  const header = records[0].map((cell) => cell.trim());
  const matchedHeader = EXPECTED_CSV_HEADERS.find(
    (candidate) =>
      header.length === candidate.length &&
      candidate.every((col, idx) => header[idx] === col),
  );

  if (!matchedHeader) {
    throw new ThemeError(
      "CSVヘッダーは team,order,title,pro,con（または team,order,title,pro,con,description / team,order,title,description）の形式にしてください。",
      400,
    );
  }

  const proIdx = header.indexOf("pro");
  const conIdx = header.indexOf("con");
  const descIdx = header.indexOf("description");

  const rows: ParsedCsvThemeRow[] = [];
  const seenTitles = new Map<string, number>();
  const seenTeamOrders = new Map<string, number>();

  for (let i = 1; i < records.length; i += 1) {
    const raw = records[i];
    const lineNumber = i + 1;
    const team = (raw[0] ?? "").trim();
    const orderRaw = (raw[1] ?? "").trim();
    const title = normalizeThemeTitle(raw[2] ?? "");
    const pro = proIdx >= 0 ? (raw[proIdx] ?? "").trim() : "";
    const con = conIdx >= 0 ? (raw[conIdx] ?? "").trim() : "";
    const description = descIdx >= 0 ? (raw[descIdx] ?? "").trim() : "";

    if (title.length === 0) {
      continue;
    }

    if (team.length === 0) {
      throw new ThemeError(`${lineNumber}行目: team を入力してください。`, 400);
    }

    if (!/^[1-9]\d*$/.test(orderRaw)) {
      throw new ThemeError(
        `${lineNumber}行目: order は1以上の整数で指定してください。`,
        400,
      );
    }
    const order = Number(orderRaw);

    if (title.length > 200) {
      throw new ThemeError(
        `${lineNumber}行目: title は200文字以内で入力してください。`,
        400,
      );
    }

    if (pro.length > 2000 || con.length > 2000) {
      throw new ThemeError(
        `${lineNumber}行目: pro/con は2000文字以内で入力してください。`,
        400,
      );
    }

    if (description.length > 4000) {
      throw new ThemeError(
        `${lineNumber}行目: description は4000文字以内で入力してください。`,
        400,
      );
    }

    const prevTitleLine = seenTitles.get(title);
    if (prevTitleLine !== undefined) {
      throw new ThemeError(
        `CSV内でテーマ名が重複しています: 「${title}」（${prevTitleLine}行目と${lineNumber}行目）`,
        400,
      );
    }
    seenTitles.set(title, lineNumber);

    const teamOrderKey = `${team}\0${order}`;
    const prevOrderLine = seenTeamOrders.get(teamOrderKey);
    if (prevOrderLine !== undefined) {
      throw new ThemeError(
        `CSV内でチーム「${team}」の order=${order} が重複しています（${prevOrderLine}行目と${lineNumber}行目）。`,
        400,
      );
    }
    seenTeamOrders.set(teamOrderKey, lineNumber);

    rows.push({ team, order, title, description, pro, con, lineNumber });
  }

  if (rows.length === 0) {
    throw new ThemeError(
      "取り込み可能なテーマ（titleが空でない行）がありません。",
      400,
    );
  }

  rows.sort((a, b) => {
    if (a.team !== b.team) return a.team.localeCompare(b.team, "ja");
    return a.order - b.order;
  });

  return rows;
}

export function validateReorderPositions(
  currentPositions: number[],
  requestedPositions: number[],
): number[] {
  if (requestedPositions.length !== currentPositions.length) {
    throw new ThemeError(
      "並び順は現在の未割当テーマの順番を過不足なく指定してください。",
      400,
    );
  }

  const currentSet = new Set(currentPositions);
  const requestedSet = new Set(requestedPositions);

  if (
    requestedSet.size !== requestedPositions.length ||
    !currentPositions.every((pos) => requestedSet.has(pos)) ||
    !requestedPositions.every((pos) => currentSet.has(pos))
  ) {
    throw new ThemeError(
      "並び順は現在の未割当テーマの順番を過不足なく指定してください。",
      400,
    );
  }

  return requestedPositions;
}

export function computeCompactedMoves(
  positions: number[],
): Array<{ from: number; to: number }> {
  const sorted = [...positions].sort((a, b) => a - b);
  return sorted
    .map((from, idx) => ({ from, to: idx + 1 }))
    .filter((move) => move.from !== move.to);
}

export function computeReorderMoves(
  requestedPositions: number[],
): Array<{ from: number; to: number }> {
  return requestedPositions
    .map((from, idx) => ({ from, to: idx + 1 }))
    .filter((move) => move.from !== move.to);
}

async function applyPendingPositionMoves(
  tx: Prisma.TransactionClient,
  teamId: string,
  moves: Array<{ from: number; to: number }>,
): Promise<void> {
  if (moves.length === 0) return;

  const fromPositions = moves.map((m) => m.from);
  const existing = await tx.pendingTheme.findMany({
    where: { teamId, position: { in: fromPositions } },
    select: {
      position: true,
      title: true,
      description: true,
      pro: true,
      con: true,
      createdById: true,
    },
  });
  const byPosition = new Map(existing.map((row) => [row.position, row]));
  const rowsToCreate = moves.map((move) => {
    const row = byPosition.get(move.from);
    if (!row) {
      throw new ThemeError("待機中テーマが見つかりません。", 404);
    }
    return {
      teamId,
      position: move.to,
      title: row.title,
      description: row.description,
      pro: row.pro,
      con: row.con,
      createdById: row.createdById,
    };
  });

  // Delete and recreate so position never leaves [1, 12] (DB CHECK constraint).
  await tx.pendingTheme.deleteMany({
    where: { teamId, position: { in: fromPositions } },
  });
  await tx.pendingTheme.createMany({ data: rowsToCreate });
}

export async function compactTeamPendingPositions(
  tx: Prisma.TransactionClient,
  teamId: string,
): Promise<void> {
  const rows = await tx.pendingTheme.findMany({
    where: { teamId },
    orderBy: { position: "asc" },
    select: { position: true },
  });
  const moves = computeCompactedMoves(rows.map((r) => r.position));
  await applyPendingPositionMoves(tx, teamId, moves);
}

async function assertTitleUnique(
  tx: Prisma.TransactionClient,
  title: string,
  excludePending?: { teamId: string; position: number },
): Promise<void> {
  const existingTopic = await tx.topic.findUnique({
    where: { title },
    select: { recordingId: true },
  });
  if (existingTopic) {
    throw new ThemeError(
      `テーマ名「${title}」は既に割当済みテーマとして登録されています。`,
      409,
    );
  }

  const existingPending = await tx.pendingTheme.findUnique({
    where: { title },
    select: { teamId: true, position: true },
  });
  if (
    existingPending &&
    !(
      excludePending &&
      existingPending.teamId === excludePending.teamId &&
      existingPending.position === excludePending.position
    )
  ) {
    throw new ThemeError(
      `テーマ名「${title}」は既に未割当テーマとして登録されています。`,
      409,
    );
  }
}

async function countTeamThemes(
  tx: Prisma.TransactionClient,
  teamId: string,
): Promise<{ topicCount: number; pendingCount: number; total: number }> {
  const [topicCount, pendingCount] = await Promise.all([
    tx.topic.count({
      where: { recording: { teamId, status: { not: "CANCELLED" } } },
    }),
    tx.pendingTheme.count({ where: { teamId } }),
  ]);
  return { topicCount, pendingCount, total: topicCount + pendingCount };
}

export async function getThemesOverview(
  db: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<ThemesOverview> {
  const [teams, topicRecordings, pendingThemes] = await Promise.all([
    db.team.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, color: true },
    }),
    db.recording.findMany({
      where: {
        teamId: { not: null },
        status: { not: "CANCELLED" },
        topic: { isNot: null },
      },
      orderBy: [
        { sessionNumber: "asc" },
        { createdAt: "asc" },
        { id: "asc" },
      ],
      select: {
        id: true,
        teamId: true,
        sessionNumber: true,
        status: true,
        topic: {
          select: { title: true, description: true, pro: true, con: true },
        },
        attempts: {
          select: { success: true },
        },
      },
    }),
    db.pendingTheme.findMany({
      orderBy: [{ teamId: "asc" }, { position: "asc" }],
      select: {
        teamId: true,
        position: true,
        title: true,
        description: true,
        pro: true,
        con: true,
      },
    }),
  ]);

  const topicsByTeam = new Map<string, typeof topicRecordings>();
  for (const rec of topicRecordings) {
    if (!rec.teamId || !rec.topic) continue;
    const list = topicsByTeam.get(rec.teamId) ?? [];
    list.push(rec);
    topicsByTeam.set(rec.teamId, list);
  }

  const pendingByTeam = new Map<string, typeof pendingThemes>();
  for (const item of pendingThemes) {
    const list = pendingByTeam.get(item.teamId) ?? [];
    list.push(item);
    pendingByTeam.set(item.teamId, list);
  }

  const summary = {
    total: 0,
    completed: 0,
    booked: 0,
    retry: 0,
    pending: 0,
  };

  const teamSummaries: TeamThemeSummary[] = teams.map((team) => {
    const teamTopics = topicsByTeam.get(team.id) ?? [];
    const teamPending = pendingByTeam.get(team.id) ?? [];

    let completedCount = 0;
    let bookedCount = 0;
    let retryCount = 0;
    const items: ThemeItem[] = [];

    for (const rec of teamTopics) {
      if (!rec.topic) continue;
      const status = deriveTopicStatus({
        status: rec.status,
        attempts: rec.attempts,
      });
      if (status === "COMPLETED") completedCount += 1;
      else if (status === "BOOKED") bookedCount += 1;
      else retryCount += 1;

      items.push({
        kind: "topic",
        id: rec.id,
        order: items.length + 1,
        title: rec.topic.title,
        description: rec.topic.description,
        pro: rec.topic.pro,
        con: rec.topic.con,
        status,
        recordingId: rec.id,
        sessionNumber: rec.sessionNumber,
      });
    }

    for (const pending of teamPending) {
      items.push({
        kind: "pending",
        id: `${pending.teamId}:${pending.position}`,
        order: items.length + 1,
        title: pending.title,
        description: pending.description,
        pro: pending.pro,
        con: pending.con,
        status: "PENDING",
        position: pending.position,
      });
    }

    const pendingCount = teamPending.length;
    const totalCount = items.length;

    summary.completed += completedCount;
    summary.booked += bookedCount;
    summary.retry += retryCount;
    summary.pending += pendingCount;
    summary.total += totalCount;

    return {
      id: team.id,
      name: team.name,
      color: team.color,
      completedCount,
      bookedCount,
      retryCount,
      pendingCount,
      totalCount,
      items,
    };
  });

  return { teams: teamSummaries, summary };
}

export async function createPendingTheme(
  tx: Prisma.TransactionClient,
  input: {
    teamId: string;
    title: string;
    description: string;
    pro: string;
    con: string;
    createdById: string;
  },
) {
  const team = await tx.team.findUnique({
    where: { id: input.teamId },
    select: { id: true, name: true },
  });
  if (!team) {
    throw new ThemeError("指定されたチームが見つかりません。", 404);
  }

  const title = normalizeThemeTitle(input.title);
  const description = input.description.trim();
  const pro = input.pro.trim();
  const con = input.con.trim();

  const counts = await countTeamThemes(tx, input.teamId);
  if (counts.total >= MAX_THEMES_PER_TEAM) {
    throw new ThemeError(
      `チーム「${team.name}」のテーマ数は上限（${MAX_THEMES_PER_TEAM}件）に達しています。`,
      400,
    );
  }

  await assertTitleUnique(tx, title);

  const last = await tx.pendingTheme.findFirst({
    where: { teamId: input.teamId },
    orderBy: { position: "desc" },
    select: { position: true },
  });
  const nextPosition = (last?.position ?? 0) + 1;

  return tx.pendingTheme.create({
    data: {
      teamId: input.teamId,
      position: nextPosition,
      title,
      description,
      pro,
      con,
      createdById: input.createdById,
    },
  });
}

export async function updatePendingTheme(
  tx: Prisma.TransactionClient,
  input: {
    teamId: string;
    position: number;
    title: string;
    description: string;
    pro: string;
    con: string;
  },
) {
  const existing = await tx.pendingTheme.findUnique({
    where: {
      teamId_position: { teamId: input.teamId, position: input.position },
    },
    select: { teamId: true, position: true },
  });
  if (!existing) {
    throw new ThemeError("対象の未割当テーマが見つかりません。", 404);
  }

  const title = normalizeThemeTitle(input.title);
  const description = input.description.trim();
  const pro = input.pro.trim();
  const con = input.con.trim();

  await assertTitleUnique(tx, title, {
    teamId: input.teamId,
    position: input.position,
  });

  return tx.pendingTheme.update({
    where: {
      teamId_position: { teamId: input.teamId, position: input.position },
    },
    data: { title, description, pro, con },
  });
}

export async function deletePendingTheme(
  tx: Prisma.TransactionClient,
  input: { teamId: string; position: number },
): Promise<void> {
  const existing = await tx.pendingTheme.findUnique({
    where: {
      teamId_position: { teamId: input.teamId, position: input.position },
    },
    select: { teamId: true, position: true },
  });
  if (!existing) {
    throw new ThemeError("対象の未割当テーマが見つかりません。", 404);
  }

  await tx.pendingTheme.delete({
    where: {
      teamId_position: { teamId: input.teamId, position: input.position },
    },
  });

  await compactTeamPendingPositions(tx, input.teamId);
}

export async function reorderPendingThemes(
  tx: Prisma.TransactionClient,
  input: { teamId: string; positions: number[] },
): Promise<void> {
  const current = await tx.pendingTheme.findMany({
    where: { teamId: input.teamId },
    orderBy: { position: "asc" },
    select: { position: true },
  });

  const validated = validateReorderPositions(
    current.map((c) => c.position),
    input.positions,
  );
  const moves = computeReorderMoves(validated);
  await applyPendingPositionMoves(tx, input.teamId, moves);
}

export async function importThemesCsv(
  tx: Prisma.TransactionClient,
  input: { csv: string; createdById: string },
): Promise<{ importedCount: number }> {
  const rows = parseThemesCsv(input.csv);

  const [teams, existingTopics, existingPending] = await Promise.all([
    tx.team.findMany({ select: { id: true, name: true } }),
    tx.topic.findMany({ select: { title: true } }),
    tx.pendingTheme.findMany({
      select: { teamId: true, position: true, title: true },
    }),
  ]);

  const teamByName = new Map(teams.map((t) => [t.name.trim(), t]));

  const rowsByTeamId = new Map<string, ParsedCsvThemeRow[]>();
  for (const row of rows) {
    const team = teamByName.get(row.team) ??
      (/^[A-G]$/.test(row.team) ? teamByName.get("Team " + row.team) : undefined);
    if (!team) {
      throw new ThemeError(
        `${row.lineNumber}行目: 存在しないチーム名です「${row.team}」。`,
        400,
      );
    }
    const list = rowsByTeamId.get(team.id) ?? [];
    list.push(row);
    rowsByTeamId.set(team.id, list);
  }

  const existingTitles = new Set<string>([
    ...existingTopics.map((t) => normalizeThemeTitle(t.title)),
    ...existingPending.map((p) => normalizeThemeTitle(p.title)),
  ]);
  const duplicateTitles = rows
    .filter((row) => existingTitles.has(row.title))
    .map((row) => row.title);

  if (duplicateTitles.length > 0) {
    const uniqueDups = Array.from(new Set(duplicateTitles));
    throw new ThemeError(
      `既に登録されているテーマ名が含まれています: ${uniqueDups.join("、")}`,
      409,
    );
  }

  const maxPositionByTeam = new Map<string, number>();
  for (const pending of existingPending) {
    const currentMax = maxPositionByTeam.get(pending.teamId) ?? 0;
    if (pending.position > currentMax) {
      maxPositionByTeam.set(pending.teamId, pending.position);
    }
  }

  const toCreate: Prisma.PendingThemeCreateManyInput[] = [];
  for (const [teamId, teamRows] of rowsByTeamId.entries()) {
    const team = teams.find((t) => t.id === teamId)!;
    const counts = await countTeamThemes(tx, teamId);
    if (counts.total + teamRows.length > MAX_THEMES_PER_TEAM) {
      throw new ThemeError(
        `チーム「${team.name}」のテーマ数が上限（${MAX_THEMES_PER_TEAM}件）を超えます（現在${counts.total}件 + 追加${teamRows.length}件）。`,
        400,
      );
    }

    const sorted = [...teamRows].sort((a, b) => a.order - b.order);
    let nextPos = (maxPositionByTeam.get(teamId) ?? 0) + 1;
    for (const row of sorted) {
      toCreate.push({
        teamId,
        position: nextPos,
        title: row.title,
        description: row.description,
        pro: row.pro,
        con: row.con,
        createdById: input.createdById,
      });
      nextPos += 1;
    }
  }

  await tx.pendingTheme.createMany({ data: toCreate });
  return { importedCount: toCreate.length };
}

export async function assignNextPendingTheme(
  tx: Prisma.TransactionClient,
  input: { teamId: string; recordingId: string },
) {
  const existingTopic = await tx.topic.findUnique({
    where: { recordingId: input.recordingId },
    select: { recordingId: true },
  });
  if (existingTopic) {
    return null;
  }

  const next = await tx.pendingTheme.findFirst({
    where: { teamId: input.teamId },
    orderBy: { position: "asc" },
  });
  if (!next) {
    return null;
  }

  await tx.pendingTheme.delete({
    where: {
      teamId_position: { teamId: input.teamId, position: next.position },
    },
  });

  const topic = await tx.topic.create({
    data: {
      recordingId: input.recordingId,
      title: next.title,
      description: next.description,
      pro: next.pro,
      con: next.con,
    },
  });

  await compactTeamPendingPositions(tx, input.teamId);

  return topic;
}

// A cancelled first booking releases its topic. A retake must keep its original topic.
export async function releaseTheme(tx: Prisma.TransactionClient, id: string) {
  const row = await tx.recording.findUnique({
    where: { id }, include: { topic: true, attempts: {select:{id:true}} },
  });
  if (!row?.teamId || !row.topic || row.attempts.length) return;
  const teamId=row.teamId;
  const waiting=await tx.pendingTheme.findMany({where:{teamId},orderBy:{position:"asc"}});
  const {title,description,pro,con}=row.topic;
  await tx.topic.delete({where:{recordingId:id}});
  await tx.pendingTheme.deleteMany({where:{teamId}});
  await tx.pendingTheme.createMany({data:[
    {teamId,position:1,title,description,pro,con,createdById:row.createdById},
    ...waiting.map((item,i)=>({...item,position:i+2}))
  ]});
}
