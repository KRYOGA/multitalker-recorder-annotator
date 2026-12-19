import { RecordingStatus } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth-helpers";
import { computeGlobalOverlapPairs, getBufferedInterval, intervalsOverlap } from "@/lib/booking";
import {
  getJstTodayStr,
  jstDateEndExclusiveToUtc,
  jstDateStartToUtc,
} from "@/lib/jst";
import { prisma } from "@/lib/prisma";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const QUERY_BUFFER_MARGIN_MS = 4 * 60 * 60 * 1000;

export async function GET(request: NextRequest) {
  const authResult = await requireApiAdmin();
  if (authResult.errorResponse) return authResult.errorResponse;

  const { searchParams } = new URL(request.url);
  const fromParam = searchParams.get("from");
  const toParam = searchParams.get("to");
  const filterUserId = searchParams.get("userId") || null;
  const filterTeamId = searchParams.get("teamId") || null;
  const filterRecordingId = searchParams.get("recordingId") || null;

  const today = getJstTodayStr();
  const fromStr = fromParam && DATE_RE.test(fromParam) ? fromParam : today;
  const toStr = toParam && DATE_RE.test(toParam) ? toParam : fromStr;

  const rangeStart = jstDateStartToUtc(fromStr);
  const rangeEnd = jstDateEndExclusiveToUtc(toStr);

  const [users, teams, allRecordings, confirmedRaw] = await Promise.all([
    prisma.user.findMany({
      orderBy: [{ name: "asc" }, { email: "asc" }],
      select: { id: true, name: true, email: true, image: true },
    }),
    prisma.team.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        color: true,
        members: { select: { userId: true } },
      },
    }),
    prisma.recording.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        title: true,
        status: true,
        teamId: true,
        participants: { select: { userId: true } },
      },
    }),
    prisma.recording.findMany({
      where: {
        status: RecordingStatus.CONFIRMED,
        confirmedStartAt: {
          not: null,
          lt: new Date(rangeEnd.getTime() + QUERY_BUFFER_MARGIN_MS),
        },
        confirmedEndAt: {
          not: null,
          gt: new Date(rangeStart.getTime() - QUERY_BUFFER_MARGIN_MS),
        },
      },
      include: {
        team: { select: { id: true, name: true, color: true } },
        participants: {
          include: {
            user: { select: { id: true, name: true, email: true } },
          },
        },
      },
      orderBy: { confirmedStartAt: "asc" },
    }),
  ]);

  let targetUserIds: string[] | undefined;
  if (filterUserId) {
    targetUserIds = [filterUserId];
  } else if (filterTeamId) {
    const targetTeam = teams.find((t) => t.id === filterTeamId);
    if (targetTeam) {
      targetUserIds = targetTeam.members.map((m) => m.userId);
    }
  } else if (filterRecordingId) {
    const targetRec = allRecordings.find((r) => r.id === filterRecordingId);
    if (targetRec) {
      targetUserIds = targetRec.participants.map((p) => p.userId);
    }
  }

  const availabilities = await prisma.availability.findMany({
    where: {
      ...(targetUserIds ? { userId: { in: targetUserIds } } : {}),
      startAt: { lt: rangeEnd },
      endAt: { gt: rangeStart },
    },
    include: {
      user: { select: { id: true, name: true, email: true } },
    },
    orderBy: [{ startAt: "asc" }, { userId: "asc" }],
  });

  const rangeInterval = {
    startMs: rangeStart.getTime(),
    endMs: rangeEnd.getTime(),
  };

  const visibleConfirmed = confirmedRaw.filter((rec) => {
    if (!rec.confirmedStartAt || !rec.confirmedEndAt) return false;
    const block = getBufferedInterval(
      rec.confirmedStartAt,
      rec.confirmedEndAt,
      rec.beforeBufferMinutes,
      rec.afterBufferMinutes,
    );
    return intervalsOverlap(block, rangeInterval);
  });

  const overlapMap = computeGlobalOverlapPairs(
    visibleConfirmed.map((rec) => ({
      id: rec.id,
      title: rec.title,
      participantIds: rec.participants.map((p) => p.userId),
      confirmedStartAt: rec.confirmedStartAt!,
      confirmedEndAt: rec.confirmedEndAt!,
      beforeBufferMinutes: rec.beforeBufferMinutes,
      afterBufferMinutes: rec.afterBufferMinutes,
    })),
  );

  return NextResponse.json({
    users,
    teams: teams.map((t) => ({
      id: t.id,
      name: t.name,
      color: t.color,
      memberIds: t.members.map((m) => m.userId),
    })),
    recordings: allRecordings.map((r) => ({
      id: r.id,
      title: r.title,
      status: r.status,
      participantIds: r.participants.map((p) => p.userId),
    })),
    availabilities: availabilities.map((a) => ({
      id: a.id,
      userId: a.userId,
      userName: a.user.name ?? a.user.email,
      startAt: a.startAt.toISOString(),
      endAt: a.endAt.toISOString(),
    })),
    confirmedRecordings: visibleConfirmed.map((rec) => ({
      id: rec.id,
      title: rec.title,
      team: rec.team,
      confirmedStartAt: rec.confirmedStartAt!.toISOString(),
      confirmedEndAt: rec.confirmedEndAt!.toISOString(),
      beforeBufferMinutes: rec.beforeBufferMinutes,
      afterBufferMinutes: rec.afterBufferMinutes,
      location: rec.location,
      participants: rec.participants.map((p) => ({
        id: p.user.id,
        name: p.user.name ?? p.user.email,
      })),
      overlappingRecordings: overlapMap[rec.id] ?? [],
    })),
  });
}
