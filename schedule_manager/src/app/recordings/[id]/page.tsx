import { RecordingStatus, UserRole } from "@prisma/client";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarCheck2,
  CalendarClock,
  Edit3,
  FileText,
  MapPin,
  Users,
} from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { BookingControls } from "@/components/BookingControls";
import { CandidateList } from "@/components/CandidateList";
import { RecordingDeleteButton } from "@/components/RecordingDeleteButton";
import { requireAuth } from "@/lib/auth-helpers";
import {
  formatJstFullDateLabel,
  utcToJstDateStr,
  utcToJstTimeStr,
} from "@/lib/jst";
import { getRecordingDetailWithCandidates } from "@/lib/recording-service";
import { getTeamColorClasses } from "@/lib/team-colors";

export const dynamic = "force-dynamic";

const STATUS_LABELS: Record<
  RecordingStatus,
  { label: string; className: string }
> = {
  DRAFT: {
    label: "日程調整中",
    className: "bg-amber-50 text-amber-700 border-amber-200",
  },
  CONFIRMED: {
    label: "確定済み",
    className: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  CANCELLED: {
    label: "中止",
    className: "bg-slate-100 text-slate-600 border-slate-200",
  },
};

export default async function RecordingDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireAuth();
  const { id } = await params;

  const detail = await getRecordingDetailWithCandidates(id);
  if (!detail) {
    notFound();
  }

  const { recording, commonWindows, candidates } = detail;
  const isAdmin = user.role === UserRole.ADMIN;
  const statusInfo = STATUS_LABELS[recording.status];
  const zeroAvailNames = recording.participants
    .filter((p) => (p.futureAvailabilityCount ?? 0) === 0)
    .map((p) => p.name ?? p.email);

  const confirmedBlock =
    recording.status === RecordingStatus.CONFIRMED &&
    recording.confirmedStartAt &&
    recording.confirmedEndAt
      ? (() => {
          const start = new Date(recording.confirmedStartAt);
          const end = new Date(recording.confirmedEndAt);
          return {
            dateLabel: formatJstFullDateLabel(utcToJstDateStr(start)),
            mainRange: `${utcToJstTimeStr(start)} 〜 ${utcToJstTimeStr(end)}`,

          };
        })()
      : null;

  return (
    <AppShell user={user} activePath="/recordings">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="h-4 w-4" />
            Dashboardに戻る
          </Link>

          {isAdmin && (
            <div className="flex items-center gap-2">
              <Link
                href={`/recordings/${recording.id}/edit`}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Edit3 className="h-3.5 w-3.5" />
                編集
              </Link>
              <RecordingDeleteButton
                recordingId={recording.id}
                title={recording.title}
              />
            </div>
          )}
        </div>

        {/* Confirmed Schedule Banner */}
        {confirmedBlock && (
          <section className="rounded-2xl border border-emerald-300 bg-emerald-50/80 p-5 shadow-2xs">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                  <CalendarCheck2 className="h-4 w-4 text-emerald-700" />
                  確定済み日程（JST）
                </div>
                <div className="mt-1.5 text-lg font-bold text-emerald-950 sm:text-xl">
                  {confirmedBlock.dateLabel} {confirmedBlock.mainRange}
                </div>
                <div className="mt-1 text-xs text-emerald-800">
                  次の録音まで最低5分の休憩
                  {recording.location && ` ／ 場所：${recording.location}`}
                </div>
              </div>
            </div>

            {isAdmin && recording.globalOverlaps.length > 0 && (
              <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div>
                  <span className="font-bold">他Recordingとの時間重複警告：</span>
                  別参加者の確定済みRecording（
                  {recording.globalOverlaps.map((o, idx) => (
                    <span key={o.recordingId}>
                      {idx > 0 && "、"}
                      <Link
                        href={`/recordings/${o.recordingId}`}
                        className="font-semibold underline hover:text-indigo-700"
                      >
                        {o.title}
                      </Link>
                    </span>
                  ))}
                  ）と時間帯が重なっています。部屋・機材・担当者の重複がないかご確認ください。
                </div>
              </div>
            )}
          </section>
        )}

        {/* Recording Overview */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs sm:p-6">
          <div className="flex flex-wrap items-center gap-2">
            {recording.team && (() => {
              const teamStyle = getTeamColorClasses(recording.team.color);
              return (
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-bold ${teamStyle.badge}`}
                >
                  <span className={`h-2 w-2 rounded-full ${teamStyle.dot}`} />
                  {recording.team.name}
                </span>
              );
            })()}
            <span
              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusInfo.className}`}
            >
              {recording.completed?"完了":statusInfo.label}
            </span>
            {(recording.searchStartDate || recording.searchEndDate) && (
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                対象期間：{recording.searchStartDate ?? "指定なし"} 〜{" "}
                {recording.searchEndDate ?? "指定なし"}
              </span>
            )}
          </div>

          <h1 className="mt-3 text-xl font-bold text-slate-900 sm:text-2xl">
            {recording.title}
          </h1>

          <div className="mt-4 grid gap-3 text-xs text-slate-600 sm:grid-cols-2 sm:text-sm">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 shrink-0 text-indigo-600" />
              <span>
                本番 <strong>{recording.durationMinutes}分</strong> ／ 休憩5分以上
              </span>
            </div>

            {recording.location && (
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 shrink-0 text-indigo-600" />
                <span>{recording.location}</span>
              </div>
            )}
          </div>

          {recording.notes && (
            <div className="mt-4 rounded-xl bg-slate-50 p-3.5 text-xs text-slate-700">
              <div className="mb-1 flex items-center gap-1.5 font-semibold text-slate-800">
                <FileText className="h-3.5 w-3.5 text-slate-500" />
                メモ
              </div>
              <p className="whitespace-pre-wrap leading-relaxed">
                {recording.notes}
              </p>
            </div>
          )}
        </section>

        {/* Admin Booking Controls */}
        {isAdmin && !recording.completed && (
          <BookingControls
            recordingId={recording.id}
            title={recording.title}
            status={recording.status}
            calendarSequence={recording.calendarSequence}
            durationMinutes={recording.durationMinutes}
            beforeBufferMinutes={recording.beforeBufferMinutes}
            afterBufferMinutes={recording.afterBufferMinutes}
            confirmedStartAt={recording.confirmedStartAt}
          />
        )}

        {/* Participants */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs sm:p-6">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
              <Users className="h-4 w-4 text-indigo-600" />
              参加者（{recording.participants.length}名）
            </h2>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {recording.participants.map((p) => {
              const count = p.futureAvailabilityCount ?? 0;
              return (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {p.image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={p.image}
                        alt={p.name ?? p.email}
                        className="h-7 w-7 shrink-0 rounded-full object-cover"
                      />
                    ) : (
                      <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-semibold text-indigo-700">
                        {(p.name ?? p.email).slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-slate-900">
                        {p.name ?? "名前未設定"}
                      </div>
                      <div className="truncate text-[11px] text-slate-500">
                        {p.email}
                      </div>
                    </div>
                  </div>

                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      count > 0
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-amber-100 text-amber-800"
                    }`}
                  >
                    {count > 0 ? `登録 ${count}件` : "未登録"}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        {/* Extracted Candidates */}
        {!recording.completed && recording.status!=="CANCELLED" && <section>
          <CandidateList
            recordingId={recording.id}
            recordingStatus={recording.status}
            calendarSequence={recording.calendarSequence}
            isAdmin={isAdmin}
            commonWindows={commonWindows}
            candidates={candidates}
            durationMinutes={recording.durationMinutes}
            beforeBufferMinutes={recording.beforeBufferMinutes}
            afterBufferMinutes={recording.afterBufferMinutes}
            participantsWithZeroAvailability={zeroAvailNames}
          />
        </section>}
      </div>
    </AppShell>
  );
}
