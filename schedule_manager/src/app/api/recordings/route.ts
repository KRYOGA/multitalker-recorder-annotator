import { NextRequest, NextResponse } from "next/server";
import { requireApiAdmin, requireApiAuth } from "@/lib/auth-helpers";
import { jstDateStartToUtc } from "@/lib/jst";
import { nextSessionNumbers } from "@/lib/plan";
import { prisma } from "@/lib/prisma";
import { getAllRecordingsSummary } from "@/lib/recording-service";
import { recordingPayloadSchema } from "@/lib/validation";

export async function GET() {
  const authResult = await requireApiAuth();
  if (authResult.errorResponse) return authResult.errorResponse;

  const recordings = await getAllRecordingsSummary();
  return NextResponse.json({ recordings });
}

export async function POST(request: NextRequest) {
  const authResult = await requireApiAdmin();
  if (authResult.errorResponse) return authResult.errorResponse;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "リクエスト形式が不正です。" },
      { status: 400 },
    );
  }

  const parsed = recordingPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "入力値が不正です。" },
      { status: 400 },
    );
  }

  const data = parsed.data;
  const teamId = data.teamId;

  if (teamId) {
    const team = await prisma.team.findUnique({
      where: { id: teamId },
      select: { id: true },
    });
    if (!team) {
      return NextResponse.json(
        { error: "指定されたチームが見つかりません。" },
        { status: 400 },
      );
    }
  }

  const existingUsers = await prisma.user.findMany({
    where: { id: { in: data.participantIds } },
    select: { id: true },
  });
  if (existingUsers.length !== data.participantIds.length) {
    return NextResponse.json(
      { error: "存在しない参加者が含まれています。" },
      { status: 400 },
    );
  }

  const count = data.sessionCount ?? 1;
  const searchStartDate = data.searchStartDate
    ? jstDateStartToUtc(data.searchStartDate)
    : null;
  const searchEndDate = data.searchEndDate
    ? jstDateStartToUtc(data.searchEndDate)
    : null;

  const createdList = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(742016)`;
    const members = await tx.teamMember.findMany({ where: { teamId } });
    if (
      members.length !== 4 ||
      members.some((m) => !data.participantIds.includes(m.userId))
    )
      return [];
    const used = await tx.recording.findMany({
      where: { teamId },
      select: { sessionNumber: true },
    });
    const numbers = nextSessionNumbers(
      used.map((r) => r.sessionNumber),
      count,
    );
    if (!numbers || (await tx.recording.count()) + count > 84) return [];
    const createdIds: string[] = [];
    for (const sessionNumber of numbers) {
      const recTitle =
        count === 1 ? data.title : `${data.title} #${sessionNumber}`;
      const rec = await tx.recording.create({
        data: {
          title: recTitle,
          durationMinutes: data.durationMinutes,
          beforeBufferMinutes: data.beforeBufferMinutes,
          afterBufferMinutes: data.afterBufferMinutes,
          location: data.location || null,
          notes: data.notes || null,
          searchStartDate,
          searchEndDate,
          teamId,
          sessionNumber,
          createdById: authResult.user.id,
        },
      });

      await tx.recordingParticipant.createMany({
        data: data.participantIds.map((userId) => ({
          recordingId: rec.id,
          userId,
        })),
      });

      createdIds.push(rec.id);
    }
    return createdIds;
  });

  if (!createdList.length)
    return NextResponse.json(
      { error: "固定チーム4名、各12件・全体84件の上限を確認してください。" },
      { status: 409 },
    );
  return NextResponse.json(
    { id: createdList[0], ids: createdList, count: createdList.length },
    { status: 201 },
  );
}
