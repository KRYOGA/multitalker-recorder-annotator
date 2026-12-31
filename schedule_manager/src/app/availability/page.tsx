import { RecordingStatus } from "@prisma/client";
import { AppShell } from "@/components/AppShell";
import { AvailabilityCalendar } from "@/components/AvailabilityCalendar";
import { requireAuth } from "@/lib/auth-helpers";
import {
  getJstTodayStr,
  getJstMonthDates,
  jstDateEndExclusiveToUtc,
  jstDateStartToUtc,
} from "@/lib/jst";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function AvailabilityPage() {
  const user = await requireAuth();
  const today = getJstTodayStr();
  const monthDates = getJstMonthDates(today);
  const rangeStart = jstDateStartToUtc(monthDates[0]);
  const rangeEnd = jstDateEndExclusiveToUtc(monthDates[monthDates.length - 1]);

  const [availabilities, confirmedRecordings] = await Promise.all([
    prisma.availability.findMany({
      where: {
        userId: user.id,
        startAt: { lt: rangeEnd },
        endAt: { gt: rangeStart },
      },
      orderBy: { startAt: "asc" },
    }),
    prisma.recording.findMany({
      where: {
        status: RecordingStatus.CONFIRMED,
        confirmedStartAt: { not: null, lt: rangeEnd },
        confirmedEndAt: { not: null, gt: rangeStart },
        OR: [{participants: { some: { userId: user.id } }},{supervisorIds:{has:user.id}}],
      },
      select: {
        id: true,
        title: true,
        confirmedStartAt: true,
        confirmedEndAt: true,
        beforeBufferMinutes: true,
        afterBufferMinutes: true,
        location: true,
      },
      orderBy: { confirmedStartAt: "asc" },
    }),
  ]);

  return (
    <AppShell user={user} activePath="/availability">
      <div className="space-y-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
            My Availability
          </h1>
          <p className="mt-1 text-xs text-slate-500 sm:text-sm">
            登録した参加可能日時はすべてのRecordingで再利用されます（10分刻み・20分以上・日本時間）。
          </p>
        </div>

        <AvailabilityCalendar
          initialToday={today}
          initialAvailabilities={availabilities.map((a) => ({
            id: a.id,
            startAt: a.startAt.toISOString(),
            endAt: a.endAt.toISOString(),
          }))}
          initialConfirmedRecordings={confirmedRecordings.map((r) => ({
            id: r.id,
            title: r.title,
            confirmedStartAt: r.confirmedStartAt!.toISOString(),
            confirmedEndAt: r.confirmedEndAt!.toISOString(),
            beforeBufferMinutes: r.beforeBufferMinutes,
            afterBufferMinutes: r.afterBufferMinutes,
            location: r.location,
          }))}
        />
      </div>
    </AppShell>
  );
}
