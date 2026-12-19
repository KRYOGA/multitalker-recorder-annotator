"use client";

import { RecordingStatus } from "@prisma/client";
import {
  AlertTriangle,
  CalendarCheck2,
  CalendarClock,
  MapPin,
  Search,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import {
  formatJstDateLabel,
  utcToJstDateStr,
  utcToJstTimeStr,
} from "@/lib/jst";
import { RecordingSummaryItem } from "@/lib/recording-service";
import { getTeamColorClasses } from "@/lib/team-colors";

interface DashboardTeamOption {
  id: string;
  name: string;
  color: string;
}

interface DashboardClientProps {
  recordings: RecordingSummaryItem[];
  teams: DashboardTeamOption[];
  currentUserId: string;
  isAdmin: boolean;
}

type FilterTab = "ALL" | "MINE" | "DRAFT" | "CONFIRMED";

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

export function DashboardClient({
  recordings,
  teams,
  currentUserId,
  isAdmin,
}: DashboardClientProps) {
  const [tab, setTab] = useState<FilterTab>("ALL");
  const [teamFilter, setTeamFilter] = useState("");
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return recordings.filter((rec) => {
      if (
        tab === "MINE" &&
        !rec.participants.some((p) => p.id === currentUserId)
      ) {
        return false;
      }
      if (tab === "DRAFT" && rec.status !== RecordingStatus.DRAFT) {
        return false;
      }
      if (tab === "CONFIRMED" && rec.status !== RecordingStatus.CONFIRMED) {
        return false;
      }
      if (teamFilter && rec.team?.id !== teamFilter) {
        return false;
      }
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
  }, [recordings, tab, teamFilter, query, currentUserId]);

  const tabs: { key: FilterTab; label: string }[] = [
    { key: "ALL", label: "すべて" },
    { key: "MINE", label: "自分が参加" },
    { key: "DRAFT", label: "調整中" },
    { key: "CONFIRMED", label: "確定済み" },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between gap-2 rounded-xl bg-indigo-50 p-4 text-sm font-bold text-indigo-900">
        <span>録音完了　{recordings.filter(r=>r.completed).length} / 84 セッション</span>
        {isAdmin && <Link href="/admin/plan">録音計画・承認・結果登録 →</Link>}
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-white p-1">
          {tabs.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${
                tab === item.key
                  ? "bg-indigo-600 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {item.label}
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
              placeholder="タイトル・参加者・場所で検索"
              className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <p className="text-sm font-medium text-slate-700">
            該当するRecordingがありません
          </p>
          <p className="mt-1 text-xs text-slate-500">
            フィルターを変更するか、管理者が新しいRecordingを作成するのをお待ちください。
          </p>
        </div>
      ) : (
        <div className="grid gap-3.5 sm:grid-cols-2">
          {filtered.map((rec) => {
            const badge = STATUS_BADGE[rec.status];
            const isMine = rec.participants.some((p) => p.id === currentUserId);
            const totalMinutes =
              rec.beforeBufferMinutes +
              rec.durationMinutes +
              rec.afterBufferMinutes;

            const hasConfirmedSlot =
              rec.status === RecordingStatus.CONFIRMED &&
              rec.confirmedStartAt &&
              rec.confirmedEndAt;

            return (
              <Link
                key={rec.id}
                href={`/recordings/${rec.id}`}
                className="group block rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs transition hover:border-indigo-300 hover:shadow-sm sm:p-5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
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
                      {isMine && (
                        <span className="inline-flex items-center rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                          参加予定
                        </span>
                      )}
                      {isAdmin &&
                        rec.status === RecordingStatus.CONFIRMED &&
                        rec.globalOverlaps.length > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                            <AlertTriangle className="h-3 w-3" />
                            他Recordingと重複
                          </span>
                        )}
                    </div>
                    <h3 className="mt-2 truncate text-base font-bold text-slate-900 group-hover:text-indigo-700">
                      {rec.title}
                    </h3>
                  </div>

                  {rec.status === RecordingStatus.DRAFT && (
                    <span
                      className={`shrink-0 rounded-xl px-2.5 py-1 text-xs font-bold ${
                        rec.candidateCount > 0
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-amber-50 text-amber-700"
                      }`}
                    >
                      候補 {rec.candidateCount}件
                    </span>
                  )}
                </div>

                {hasConfirmedSlot && (
                  <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs font-semibold text-emerald-900">
                    <div className="flex items-center gap-1.5">
                      <CalendarCheck2 className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                      <span>
                        確定：
                        {formatJstDateLabel(
                          utcToJstDateStr(new Date(rec.confirmedStartAt!)),
                        )}{" "}
                        {utcToJstTimeStr(new Date(rec.confirmedStartAt!))} 〜{" "}
                        {utcToJstTimeStr(new Date(rec.confirmedEndAt!))}
                      </span>
                    </div>
                  </div>
                )}

                <div className="mt-3 space-y-1.5 text-xs text-slate-600">
                  <div className="flex items-center gap-1.5">
                    <CalendarClock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <span>
                      本番 {rec.durationMinutes}分（前{rec.beforeBufferMinutes}分 / 後
                      {rec.afterBufferMinutes}分・計{totalMinutes}分）
                    </span>
                  </div>
                  {rec.location && (
                    <div className="flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <span className="truncate">{rec.location}</span>
                    </div>
                  )}
                  {(rec.searchStartDate || rec.searchEndDate) && (
                    <div className="text-[11px] text-slate-500">
                      対象期間：{rec.searchStartDate ?? "指定なし"} 〜{" "}
                      {rec.searchEndDate ?? "指定なし"}
                    </div>
                  )}
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                  <div className="flex items-center gap-1.5 text-xs text-slate-600">
                    <Users className="h-3.5 w-3.5 text-slate-400" />
                    <span className="line-clamp-1">
                      {rec.participants
                        .map((p) => p.name ?? p.email)
                        .join("、")}
                    </span>
                  </div>
                  <span className="shrink-0 text-xs font-semibold text-indigo-600 transition-transform group-hover:translate-x-0.5">
                    詳細 →
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
