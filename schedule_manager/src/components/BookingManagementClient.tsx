"use client";

import { RecordingStatus } from "@prisma/client";
import {
  AlertTriangle,
  Ban,
  CalendarCheck2,
  ExternalLink,
  RotateCcw,
  Search,
  X,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  formatJstDateLabel,
  getJstTodayStr,
  jstDateTimeToUtc,
  utcToJstDateStr,
  utcToJstTimeStr,
} from "@/lib/jst";
import { RecordingSummaryItem } from "@/lib/recording-service";
import { getTeamColorClasses } from "@/lib/team-colors";

type StatusFilter = "ALL" | RecordingStatus;

interface BookingTeamOption {
  id: string;
  name: string;
  color: string;
}

const STATUS_BADGE: Record<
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

function buildFiveMinuteTimes(): string[] {
  const opts: string[] = [];
  for (let h = 0; h < 24; h++) {
    for (let m = 0; m < 60; m += 5) {
      opts.push(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
    }
  }
  return opts;
}

const FIVE_MINUTE_TIMES = buildFiveMinuteTimes();

export function BookingManagementClient({
  recordings,
  teams,
}: {
  recordings: RecordingSummaryItem[];
  teams: BookingTeamOption[];
}) {
  const router = useRouter();
  const [filter, setFilter] = useState<StatusFilter>("ALL");
  const [teamFilter, setTeamFilter] = useState("");
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [modalRec, setModalRec] = useState<RecordingSummaryItem | null>(null);
  const [modalDate, setModalDate] = useState(getJstTodayStr());
  const [modalTime, setModalTime] = useState("10:00");
  const [modalError, setModalError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return recordings.filter((rec) => {
      if (filter !== "ALL" && rec.status !== filter) return false;
      if (teamFilter && rec.team?.id !== teamFilter) return false;
      if (!q) return true;
      const hay = [
        rec.title,
        rec.team?.name ?? "",
        rec.location ?? "",
        ...rec.participants.map((p) => p.name ?? p.email),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [recordings, filter, teamFilter, query]);

  const openModal = (rec: RecordingSummaryItem) => {
    setModalRec(rec);
    setModalError(null);
    if (rec.confirmedStartAt) {
      const d = new Date(rec.confirmedStartAt);
      setModalDate(utcToJstDateStr(d));
      setModalTime(utcToJstTimeStr(d));
    } else {
      setModalDate(rec.searchStartDate ?? getJstTodayStr());
      setModalTime("10:00");
    }
  };

  const handleModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalRec) return;
    setBusyId(modalRec.id);
    setModalError(null);
    try {
      const startAt = jstDateTimeToUtc(modalDate, modalTime).toISOString();
      const urgent = Date.parse(startAt) - Date.now() < 12 * 3600000;
      const directlyConfirmed = urgent && window.confirm("開始まで12時間未満です。参加者全員に直接確認しましたか？");
      if (urgent && !directlyConfirmed) return;
      const res = await fetch(`/api/recordings/${modalRec.id}/booking`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          startAt,
          directlyConfirmed,
          expectedStatus: modalRec.status,
          expectedSequence: modalRec.calendarSequence,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? "確定に失敗しました。");
      }
      setModalRec(null);
      router.refresh();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : "確定に失敗しました。");
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelBooking = async (rec: RecordingSummaryItem) => {
    if (
      !window.confirm(
        `「${rec.title}」の確定済み日程をキャンセルし、未確定（調整中）に戻しますか？`,
      )
    ) {
      return;
    }
    setBusyId(rec.id);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/recordings/${rec.id}/booking`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedSequence: rec.calendarSequence }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? "キャンセルに失敗しました。");
      }
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "操作に失敗しました。");
    } finally {
      setBusyId(null);
    }
  };

  const handleStatusChange = async (
    rec: RecordingSummaryItem,
    nextStatus: "DRAFT" | "CANCELLED",
  ) => {
    const msg =
      nextStatus === "CANCELLED"
        ? `「${rec.title}」を中止（終了扱い）にしますか？`
        : `「${rec.title}」を調整中に戻しますか？`;
    if (!window.confirm(msg)) return;

    setBusyId(rec.id);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/recordings/${rec.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? "ステータス更新に失敗しました。");
      }
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "操作に失敗しました。");
    } finally {
      setBusyId(null);
    }
  };

  const tabs: { key: StatusFilter; label: string }[] = [
    { key: "ALL", label: "すべて" },
    { key: RecordingStatus.DRAFT, label: "調整中" },
    { key: RecordingStatus.CONFIRMED, label: "確定済み" },
    { key: RecordingStatus.CANCELLED, label: "中止" },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-white p-1">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setFilter(t.key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${
                filter === t.key
                  ? "bg-indigo-600 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {teams.length > 0 && (
            <select
              value={teamFilter}
              onChange={(e) => setTeamFilter(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none sm:text-sm"
            >
              <option value="">すべてのチーム</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="タイトル・参加者で検索"
              className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {errorMsg}
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
          該当するRecordingがありません
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((rec) => {
            const badge = STATUS_BADGE[rec.status];
            const isBusy = busyId === rec.id;

            return (
              <div
                key={rec.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs sm:p-5"
              >
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      {rec.team && (() => {
                        const teamStyle = getTeamColorClasses(rec.team.color);
                        return (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold ${teamStyle.badge}`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${teamStyle.dot}`} />
                            {rec.team.name}
                          </span>
                        );
                      })()}
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${badge.className}`}
                      >
                        {rec.completed?"完了":badge.label}
                      </span>
                      {rec.status === RecordingStatus.DRAFT && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            rec.candidateCount > 0
                              ? "bg-emerald-50 text-emerald-700"
                              : "bg-amber-50 text-amber-700"
                          }`}
                        >
                          候補 {rec.candidateCount}件
                        </span>
                      )}
                      {rec.status === RecordingStatus.CONFIRMED &&
                        rec.globalOverlaps.length > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                            <AlertTriangle className="h-3 w-3" />
                            他Recordingと時間重複（
                            {rec.globalOverlaps.map((g) => g.title).join("・")}）
                          </span>
                        )}
                    </div>

                    <h2 className="text-base font-bold text-slate-900">
                      <Link
                        href={`/recordings/${rec.id}`}
                        className="hover:text-indigo-700 hover:underline"
                      >
                        {rec.title}
                      </Link>
                    </h2>

                    <div className="text-xs text-slate-600">
                      参加者：
                      {rec.participants.map((p) => p.name ?? p.email).join("、")}
                      {" ／ "}本番 {rec.durationMinutes}分
                      {rec.location && ` ／ ${rec.location}`}
                    </div>

                    {rec.status === RecordingStatus.CONFIRMED &&
                      rec.confirmedStartAt &&
                      rec.confirmedEndAt && (
                        <div className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">
                          <CalendarCheck2 className="h-3.5 w-3.5" />
                          確定日時：
                          {formatJstDateLabel(
                            utcToJstDateStr(new Date(rec.confirmedStartAt)),
                          )}{" "}
                          {utcToJstTimeStr(new Date(rec.confirmedStartAt))}〜
                          {utcToJstTimeStr(new Date(rec.confirmedEndAt))}
                        </div>
                      )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Link
                      href={`/recordings/${rec.id}`}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      詳細・候補
                    </Link>

                    {!rec.completed && rec.status !== RecordingStatus.CANCELLED && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openModal(rec)}
                        className="rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                      >
                        {rec.status === RecordingStatus.CONFIRMED
                          ? "日程変更"
                          : "手動確定"}
                      </button>
                    )}

                    {!rec.completed && rec.status === RecordingStatus.CONFIRMED && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleCancelBooking(rec)}
                        className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        予約キャンセル
                      </button>
                    )}

                    {rec.completed ? null : rec.status !== RecordingStatus.CANCELLED ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleStatusChange(rec, "CANCELLED")}
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                      >
                        <Ban className="h-3.5 w-3.5" />
                        中止
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleStatusChange(rec, "DRAFT")}
                        className="inline-flex items-center gap-1 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        調整中に戻す
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Quick Manual Booking / Reschedule Modal */}
      {modalRec && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4">
          <div className="w-full max-w-md rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {modalRec.status === RecordingStatus.CONFIRMED
                  ? "確定日程の変更"
                  : "手動で日時を確定"}
              </h3>
              <button
                type="button"
                onClick={() => setModalRec(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="mb-3 text-xs font-semibold text-slate-700">
              {modalRec.title}（本番 {modalRec.durationMinutes}分）
            </p>

            {modalError && (
              <div className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {modalError}
              </div>
            )}

            <form onSubmit={handleModalSubmit} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  開催日（JST）
                </label>
                <input
                  type="date"
                  required
                  value={modalDate}
                  onChange={(e) => setModalDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  本番開始時刻（5分刻み）
                </label>
                <select
                  value={modalTime}
                  onChange={(e) => setModalTime(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                >
                  {FIVE_MINUTE_TIMES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalRec(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  閉じる
                </button>
                <button
                  type="submit"
                  disabled={busyId === modalRec.id}
                  className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {busyId === modalRec.id ? "確定中..." : "この日時で確定"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
