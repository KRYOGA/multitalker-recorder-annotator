import { RecordingStatus } from "@prisma/client";
import { AdminCalendar } from "@/components/AdminCalendar";
import { AdminSubNav } from "@/components/AdminSubNav";
import { AppShell } from "@/components/AppShell";
import { requireAdmin } from "@/lib/auth-helpers";
import { computeGlobalOverlapPairs, getBufferedInterval, intervalsOverlap } from "@/lib/booking";
import {
  getJstTodayStr,
  getJstWeekDates,
  jstDateEndExclusiveToUtc,
  jstDateStartToUtc,
} from "@/lib/jst";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const QUERY_BUFFER_MARGIN_MS = 4 * 60 * 60 * 1000;

export default async function AdminCalendarPage() {
  const user = await requireAdmin();
  const today = getJstTodayStr();
  const weekDates = getJstWeekDates(today);
  const rangeStart = jstDateStartToUtc(weekDates[0]);
  const rangeEnd = jstDateEndExclusiveToUtc(weekDates[weekDates.length - 1]);

  const [users, teams, allRecordings, availabilities, confirmedRaw] = await Promise.all([
    prisma.user.findMany({
      orderBy: [{ name: "asc" }, { email: "asc" }],
      select: { id: true, name: true, email: true },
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
        participants: { select: { userId: true } },
      },
    }),
    prisma.availability.findMany({
      where: {
        startAt: { lt: rangeEnd },
        endAt: { gt: rangeStart },
      },
      include: {
        user: { select: { id: true, name: true, email: true } },
      },
      orderBy: [{ startAt: "asc" }, { userId: "asc" }],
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

  return (
    <AppShell user={user} activePath="/admin/calendar">
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
              Admin Calendar
            </h1>
            <p className="mt-1 text-xs text-slate-500 sm:text-sm">
              全参加者の空き時間と確定済みRecording、時間帯の重複警告を確認できます。
            </p>
          </div>
          <AdminSubNav active="calendar" />
        </div>

        <AdminCalendar
          initialToday={today}
          initialUsers={users}
          initialTeams={teams.map((t) => ({
            id: t.id,
            name: t.name,
            color: t.color,
            memberIds: t.members.map((m) => m.userId),
          }))}
          initialRecordings={allRecordings.map((r) => ({
            id: r.id,
            title: r.title,
            status: r.status,
            participantIds: r.participants.map((p) => p.userId),
          }))}
          initialAvailabilities={availabilities.map((a) => ({
            id: a.id,
            userId: a.userId,
            userName: a.user.name ?? a.user.email,
            startAt: a.startAt.toISOString(),
            endAt: a.endAt.toISOString(),
          }))}
          initialConfirmedRecordings={visibleConfirmed.map((rec) => ({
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
          }))}
        />
      </div>
    </AppShell>
  );
}
