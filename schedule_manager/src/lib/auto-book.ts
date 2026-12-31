import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import {
  coverage,
  day,
  LEAD,
  loadContext,
  nextSessionNumbers,
  options,
  propose,
  type Slot,
} from "./plan";
import { prisma } from "./prisma";

// Run after a change to scheduling inputs. Each attempt reads a fresh snapshot.
export async function autoBook() {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(schedule, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        timeout: 30000,
      });
    } catch (error) {
      if (
        attempt < 3 &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ["P2034", "P2002", "P2025"].includes(error.code)
      )
        continue;
      throw error;
    }
  }
}

async function schedule(tx: Prisma.TransactionClient) {
  const ctx = await loadContext(tx);
  const earliest = Date.now() + LEAD;
  if (!Number.isFinite(ctx.start) || ctx.end <= earliest) return 0;
  const teams = await tx.team.findMany({
    orderBy: { name: "asc" },
    include: {
      members: true,
      pendingThemes: { orderBy: { position: "asc" } },
      recordings: {
        orderBy: { sessionNumber: "asc" },
        include: { participants: true, topic: true },
      },
    },
  });
  const groups: { jobs: string[]; slots: Slot[] }[] = [];
  const available = new Map<
    string,
    (typeof teams)[number]["pendingThemes"][number]
  >();
  const newRows = new Map<string, Prisma.RecordingCreateManyInput>();
  for (const team of teams) {
    const ids = team.members.map((m) => m.userId);
    if (ids.length !== 4) continue;
    const drafts = team.recordings.filter(
      (r) => r.status === "DRAFT" && !ctx.completed.has(r.id),
    );
    const used = team.recordings.map((r) => r.sessionNumber);
    const jobs: string[] = [];
    // Retakes keep their topic. Reuse cancelled bookings before creating new rows.
    for (const r of drafts.filter((r) => r.topic)) jobs.push(r.id);
    const empty = drafts.filter((r) => !r.topic);
    for (const theme of team.pendingThemes) {
      const draft = empty.shift();
      const id = draft?.id ?? randomUUID();
      if (!draft) {
        const number = nextSessionNumbers(used, 1)?.[0];
        if (!number) break;
        used.push(number);
        newRows.set(id, {
          id,
          teamId: team.id,
          sessionNumber: number,
          createdById: theme.createdById,
          title: team.name + " #" + number,
          durationMinutes: 20,
        });
      }
      jobs.push(id);
      available.set(id, theme);
    }
    if (!jobs.length) continue;
    const first = drafts.find((r) => r.id === jobs[0]);
    const job = first ?? {
      id: jobs[0],
      participants: team.members,
      durationMinutes: 20,
      searchStartDate: null,
      searchEndDate: null,
    };
    if (
      job.participants.length !== 4 ||
      job.participants.some((p) => !ids.includes(p.userId))
    )
      continue;
    const slots = options(ctx, job, earliest)
      .candidates.map((c) => ({
        ids,
        start: c.recordingStartMs,
        end: c.recordingEndMs,
        date: day(c.recordingStartMs),
        supervisors: coverage(ctx, ids, c.recordingStartMs, c.recordingEndMs),
      }))
      .filter((s) => s.supervisors.length);
    if (slots.length) groups.push({ jobs, slots });
  }
  const picks = propose(groups, ctx.fixed);
  const inserts: Prisma.RecordingCreateManyInput[] = [];
  const participants: Prisma.RecordingParticipantCreateManyInput[] = [];
  const topics: Prisma.TopicCreateManyInput[] = [];
  const taken = new Map<string, number>();
  let confirmed = 0;
  const blocked = new Set<string>();
  const existing = teams.flatMap((t) => t.recordings);
  for (const pick of picks) {
    const row = newRows.get(pick.id);
    const draft = existing.find((r) => r.id === pick.id);
    const teamId = row?.teamId ?? draft?.teamId;
    if (!teamId || blocked.has(teamId)) continue;
    if (
      draft &&
      (draft.participants.length !== 4 ||
        draft.participants.some((p) => !pick.ids.includes(p.userId)) ||
        !options(ctx, draft, earliest, pick.start).candidates.length)
    ) {
      blocked.add(teamId);
      continue;
    }
    const booking = {
      status: "CONFIRMED" as const,
      confirmedStartAt: new Date(pick.start),
      confirmedEndAt: new Date(pick.end),
      supervisorIds: pick.supervisors,
    };
    if (row) {
      inserts.push({ ...row, ...booking, calendarSequence: 1 });
      for (const userId of pick.ids)
        participants.push({ recordingId: pick.id, userId });
    } else {
      await tx.recording.update({
        where: { id: pick.id, status: "DRAFT" },
        data: { ...booking, calendarSequence: { increment: 1 } },
      });
    }
    confirmed++;
    const theme = available.get(pick.id);
    if (theme) {
      const { title, description, pro, con } = theme;
      topics.push({ recordingId: pick.id, title, description, pro, con });
      taken.set(teamId, (taken.get(teamId) ?? 0) + 1);
    }
  }
  if (inserts.length) {
    await tx.recording.createMany({ data: inserts });
    await tx.recordingParticipant.createMany({ data: participants });
  }
  for (const team of teams) {
    const count = taken.get(team.id);
    if (!count) continue;
    await tx.pendingTheme.deleteMany({ where: { teamId: team.id } });
    const rest = team.pendingThemes
      .slice(count)
      .map((theme, i) => ({ ...theme, position: i + 1 }));
    if (rest.length) await tx.pendingTheme.createMany({ data: rest });
  }
  if (topics.length) await tx.topic.createMany({ data: topics });
  return confirmed;
}
