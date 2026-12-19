"use client";

import { RecordingStatus } from "@prisma/client";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Clock,
  Filter,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addJstDays,
  formatJstDateLabel,
  getJstWeekDates,
  jstDateEndExclusiveToUtc,
  jstDateStartToUtc,
  utcToJstTimeStr,
} from "@/lib/jst";

export interface AdminCalendarUser {
  id: string;
  name: string | null;
  email: string;
}

export interface AdminCalendarTeam {
  id: string;
  name: string;
  color: string;
  memberIds: string[];
}

export interface AdminCalendarRecordingOption {
  id: string;
  title: string;
  status: RecordingStatus;
  participantIds: string[];
}

export interface AdminCalendarAvailability {
  id: string;
  userId: string;
  userName: string;
  startAt: string;
  endAt: string;
}

export interface AdminCalendarConfirmed {
  id: string;
  title: string;
  team?: { id: string; name: string; color: string } | null;
  confirmedStartAt: string;
  confirmedEndAt: string;
  beforeBufferMinutes: number;
  afterBufferMinutes: number;
  location: string | null;
  participants: { id: string; name: string }[];
  overlappingRecordings: { recordingId: string; title: string }[];
}

interface AdminCalendarProps {
  initialToday: string;
  initialUsers: AdminCalendarUser[];
  initialTeams: AdminCalendarTeam[];
  initialRecordings: AdminCalendarRecordingOption[];
  initialAvailabilities: AdminCalendarAvailability[];
  initialConfirmedRecordings: AdminCalendarConfirmed[];
}

type ViewDays = 7 | 3 | 1;
const ROW_HEIGHT_PX = 10; // 10px per 10min = 60px/hr

function minutesFromDayStart(iso: string, dateStr: string): number {
  const dayStart = jstDateStartToUtc(dateStr).getTime();
  return Math.round((new Date(iso).getTime() - dayStart) / 60_000);
}

export function AdminCalendar({
  initialToday,
  initialUsers,
  initialTeams,
  initialRecordings,
  initialAvailabilities,
  initialConfirmedRecordings,
}: AdminCalendarProps) {
  const [anchorDate, setAnchorDate] = useState(initialToday);
  const [viewDays, setViewDays] = useState<ViewDays>(7);
  const [fullDay, setFullDay] = useState(false);

  const [selectedTeamId, setSelectedTeamId] = useState("");
  const [selectedRecordingId, setSelectedRecordingId] = useState("");
  const [selectedUserId, setSelectedUserId] = useState("");
  const [showAvailabilities, setShowAvailabilities] = useState(true);
  const [showConfirmed, setShowConfirmed] = useState(true);

  const [availabilities, setAvailabilities] = useState(initialAvailabilities);
  const [confirmedRecordings, setConfirmedRecordings] = useState(
    initialConfirmedRecordings,
  );
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setViewDays(3);
    }
  }, []);

  const visibleDates = useMemo(() => {
    if (viewDays === 7) return getJstWeekDates(anchorDate);
    return Array.from({ length: viewDays }, (_, i) => addJstDays(anchorDate, i));
  }, [anchorDate, viewDays]);

  const fetchCalendar = useCallback(async () => {
    const from = visibleDates[0];
    const to = visibleDates[visibleDates.length - 1];
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams({ from, to });
      if (selectedUserId) params.set("userId", selectedUserId);
      if (selectedTeamId) params.set("teamId", selectedTeamId);
      if (selectedRecordingId) params.set("recordingId", selectedRecordingId);

      const res = await fetch(`/api/admin/calendar?${params.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? "全体カレンダーの取得に失敗しました。");
      }
      setAvailabilities(data.availabilities ?? []);
      setConfirmedRecordings(data.confirmedRecordings ?? []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "通信エラーが発生しました。");
    } finally {
      setLoading(false);
    }
  }, [visibleDates, selectedUserId, selectedTeamId, selectedRecordingId]);

  const isFirstRender = useRef(true);
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    fetchCalendar();
  }, [fetchCalendar]);

  const startHour = fullDay ? 0 : 8;
  const endHour = fullDay ? 24 : 22;
  const hours = useMemo(
    () => Array.from({ length: endHour - startHour }, (_, i) => startHour + i),
    [startHour, endHour],
  );
  const gridHeightPx = (endHour - startHour) * 60;

  // Deduplicated list of overlapping confirmed recording pairs in range
  const overlapWarnings = useMemo(() => {
    const seen = new Set<string>();
    const pairs: { a: AdminCalendarConfirmed; bId: string; bTitle: string }[] = [];
    for (const rec of confirmedRecordings) {
      for (const other of rec.overlappingRecordings) {
        const key = [rec.id, other.recordingId].sort().join("::");
        if (seen.has(key)) continue;
        seen.add(key);
        pairs.push({ a: rec, bId: other.recordingId, bTitle: other.title });
      }
    }
    return pairs;
  }, [confirmedRecordings]);

  return (
    <div className="space-y-4">
      {/* Overlap Warning Panel */}
      {overlapWarnings.length > 0 && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div className="space-y-1">
              <p className="font-bold">
                表示期間内で時間帯が重複している確定済みRecordingがあります（{overlapWarnings.length}組）
              </p>
              <ul className="list-disc space-y-1 pl-4">
                {overlapWarnings.map((pair) => (
                  <li key={`${pair.a.id}-${pair.bId}`}>
                    <Link
                      href={`/recordings/${pair.a.id}`}
                      className="font-semibold underline hover:text-indigo-700"
                    >
                      {pair.a.title}
                    </Link>{" "}
                    （{utcToJstTimeStr(new Date(pair.a.confirmedStartAt))}〜
                    {utcToJstTimeStr(new Date(pair.a.confirmedEndAt))}）と{" "}
                    <Link
                      href={`/recordings/${pair.bId}`}
                      className="font-semibold underline hover:text-indigo-700"
                    >
                      {pair.bTitle}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Toolbar & Filters */}
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                setAnchorDate((prev) =>
                  addJstDays(prev, -(viewDays === 7 ? 7 : viewDays)),
                )
              }
              aria-label="前の期間"
              className="rounded-lg border border-slate-200 bg-white p-2 text-slate-700 hover:bg-slate-50"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setAnchorDate(initialToday)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              今日
            </button>
            <button
              type="button"
              onClick={() =>
                setAnchorDate((prev) =>
                  addJstDays(prev, viewDays === 7 ? 7 : viewDays),
                )
              }
              aria-label="次の期間"
              className="rounded-lg border border-slate-200 bg-white p-2 text-slate-700 hover:bg-slate-50"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <span className="ml-1 text-xs font-semibold text-slate-700 sm:text-sm">
              {formatJstDateLabel(visibleDates[0])}
              {visibleDates.length > 1 &&
                ` 〜 ${formatJstDateLabel(visibleDates[visibleDates.length - 1])}`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
              {([7, 3, 1] as ViewDays[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setViewDays(d)}
                  className={`rounded-md px-2.5 py-1 font-semibold transition ${
                    viewDays === d
                      ? "bg-white text-indigo-700 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {d === 7 ? "週" : `${d}日`}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setFullDay((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Clock className="h-3.5 w-3.5 text-slate-500" />
              {fullDay ? "08-22時" : "24時間"}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3 text-xs">
          <div className="flex items-center gap-1.5 text-slate-500">
            <Filter className="h-3.5 w-3.5" />
            <span className="font-semibold">絞り込み:</span>
          </div>

          {initialTeams.length > 0 && (
            <select
              value={selectedTeamId}
              onChange={(e) => {
                setSelectedTeamId(e.target.value);
                if (e.target.value) {
                  setSelectedRecordingId("");
                  setSelectedUserId("");
                }
              }}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none"
            >
              <option value="">すべてのチーム</option>
              {initialTeams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}

          <select
            value={selectedRecordingId}
            onChange={(e) => {
              setSelectedRecordingId(e.target.value);
              if (e.target.value) {
                setSelectedUserId("");
                setSelectedTeamId("");
              }
            }}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none"
          >
            <option value="">すべてのRecording参加者</option>
            {initialRecordings.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title}
              </option>
            ))}
          </select>

          <select
            value={selectedUserId}
            onChange={(e) => {
              setSelectedUserId(e.target.value);
              if (e.target.value) {
                setSelectedRecordingId("");
                setSelectedTeamId("");
              }
            }}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none"
          >
            <option value="">すべてのユーザー</option>
            {initialUsers.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name ?? u.email}
              </option>
            ))}
          </select>

          <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-700">
            <input
              type="checkbox"
              checked={showAvailabilities}
              onChange={(e) => setShowAvailabilities(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600"
            />
            参加可能日時
          </label>

          <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-700">
            <input
              type="checkbox"
              checked={showConfirmed}
              onChange={(e) => setShowConfirmed(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600"
            />
            確定Recording
          </label>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {errorMsg}
        </div>
      )}

      {/* Calendar Grid */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <div className="flex border-b border-slate-200 bg-slate-50/80">
          <div className="w-12 shrink-0 border-r border-slate-200 py-2 text-center text-[10px] font-semibold text-slate-400 sm:w-14">
            JST
          </div>
          <div
            className="grid flex-1"
            style={{
              gridTemplateColumns: `repeat(${visibleDates.length}, minmax(0, 1fr))`,
            }}
          >
            {visibleDates.map((dateStr) => (
              <div
                key={dateStr}
                className={`border-r border-slate-200 py-2 text-center text-xs font-semibold last:border-r-0 ${
                  dateStr === initialToday
                    ? "bg-indigo-50/70 text-indigo-700"
                    : "text-slate-700"
                }`}
              >
                {formatJstDateLabel(dateStr)}
              </div>
            ))}
          </div>
        </div>

        <div className="relative max-h-[68vh] overflow-y-auto">
          {loading && (
            <div className="pointer-events-none absolute right-3 top-2 z-30 rounded-full bg-slate-900/80 px-2.5 py-1 text-[11px] font-medium text-white">
              読込中...
            </div>
          )}

          <div className="flex" style={{ height: `${gridHeightPx}px` }}>
            {/* Time Axis */}
            <div className="relative w-12 shrink-0 border-r border-slate-200 bg-slate-50/40 sm:w-14">
              {hours.map((h) => (
                <div
                  key={h}
                  className="absolute inset-x-0 pr-1.5 text-right text-[10px] font-medium text-slate-400"
                  style={{ top: `${(h - startHour) * 60}px` }}
                >
                  <span className="-translate-y-2 inline-block">
                    {String(h).padStart(2, "0")}:00
                  </span>
                </div>
              ))}
            </div>

            {/* Day Columns */}
            <div
              className="grid flex-1"
              style={{
                gridTemplateColumns: `repeat(${visibleDates.length}, minmax(0, 1fr))`,
              }}
            >
              {visibleDates.map((dateStr) => {
                const dayStartMs = jstDateStartToUtc(dateStr).getTime();
                const dayEndMs = jstDateEndExclusiveToUtc(dateStr).getTime();

                const dayAvails = showAvailabilities
                  ? availabilities.filter((a) => {
                      const s = new Date(a.startAt).getTime();
                      const e = new Date(a.endAt).getTime();
                      return s < dayEndMs && e > dayStartMs;
                    })
                  : [];

                // Group availability lanes per unique userId on this day
                const availUserIds = Array.from(
                  new Set(dayAvails.map((a) => a.userId)),
                );

                const dayConfirmed = showConfirmed
                  ? confirmedRecordings.filter((r) => {
                      const blkStart =
                        new Date(r.confirmedStartAt).getTime() -
                        r.beforeBufferMinutes * 60_000;
                      const blkEnd =
                        new Date(r.confirmedEndAt).getTime() +
                        r.afterBufferMinutes * 60_000;
                      return blkStart < dayEndMs && blkEnd > dayStartMs;
                    })
                  : [];

                return (
                  <div
                    key={dateStr}
                    className="relative border-r border-slate-200 last:border-r-0"
                  >
                    {hours.map((h) => {
                      const topPx = (h - startHour) * 60;
                      return (
                        <div key={h}>
                          <div
                            className="pointer-events-none absolute inset-x-0 border-t border-slate-200"
                            style={{ top: `${topPx}px` }}
                          />
                          <div
                            className="pointer-events-none absolute inset-x-0 border-t border-dashed border-slate-100"
                            style={{ top: `${topPx + 30}px` }}
                          />
                        </div>
                      );
                    })}

                    {/* Availabilities (side-by-side per user lane) */}
                    {dayAvails.map((a) => {
                      const laneIdx = availUserIds.indexOf(a.userId);
                      const laneCount = Math.max(1, availUserIds.length);
                      const rawStartMin = Math.max(
                        startHour * 60,
                        minutesFromDayStart(a.startAt, dateStr),
                      );
                      const rawEndMin = Math.min(
                        endHour * 60,
                        minutesFromDayStart(a.endAt, dateStr),
                      );
                      if (rawEndMin <= rawStartMin) return null;

                      const topPx =
                        ((rawStartMin - startHour * 60) / 10) * ROW_HEIGHT_PX;
                      const heightPx = Math.max(
                        ROW_HEIGHT_PX,
                        ((rawEndMin - rawStartMin) / 10) * ROW_HEIGHT_PX,
                      );

                      const leftPct = (laneIdx / laneCount) * 100;
                      const widthPct = 100 / laneCount;

                      return (
                        <div
                          key={a.id}
                          title={`${a.userName}: ${utcToJstTimeStr(new Date(a.startAt))}〜${utcToJstTimeStr(new Date(a.endAt))}`}
                          style={{
                            top: `${topPx}px`,
                            height: `${heightPx}px`,
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                          }}
                          className="absolute z-10 overflow-hidden rounded-md border border-indigo-300/70 bg-indigo-400/25 px-1 py-0.5 text-[10px] font-medium text-indigo-950"
                        >
                          <div className="truncate">{a.userName}</div>
                        </div>
                      );
                    })}

                    {/* Confirmed Recordings (side-by-side if multiple on same day) */}
                    {dayConfirmed.map((r, idx) => {
                      const totalConf = dayConfirmed.length;
                      const widthPct = 100 / totalConf;
                      const leftPct = idx * widthPct;

                      const mainStartMin = Math.max(
                        startHour * 60,
                        minutesFromDayStart(r.confirmedStartAt, dateStr),
                      );
                      const mainEndMin = Math.min(
                        endHour * 60,
                        minutesFromDayStart(r.confirmedEndAt, dateStr),
                      );
                      const blkStartMin = Math.max(
                        startHour * 60,
                        minutesFromDayStart(r.confirmedStartAt, dateStr) -
                          r.beforeBufferMinutes,
                      );
                      const blkEndMin = Math.min(
                        endHour * 60,
                        minutesFromDayStart(r.confirmedEndAt, dateStr) +
                          r.afterBufferMinutes,
                      );

                      if (blkEndMin <= blkStartMin) return null;

                      const blkTopPx =
                        ((blkStartMin - startHour * 60) / 10) * ROW_HEIGHT_PX;
                      const blkHeightPx = Math.max(
                        ROW_HEIGHT_PX,
                        ((blkEndMin - blkStartMin) / 10) * ROW_HEIGHT_PX,
                      );

                      const mainTopPx =
                        ((mainStartMin - startHour * 60) / 10) * ROW_HEIGHT_PX;
                      const mainHeightPx = Math.max(
                        ROW_HEIGHT_PX * 1.5,
                        ((mainEndMin - mainStartMin) / 10) * ROW_HEIGHT_PX,
                      );

                      const hasOverlap = r.overlappingRecordings.length > 0;

                      return (
                        <Link
                          key={r.id}
                          href={`/recordings/${r.id}`}
                          title={`${r.title} (${utcToJstTimeStr(new Date(r.confirmedStartAt))}〜${utcToJstTimeStr(new Date(r.confirmedEndAt))})`}
                          style={{
                            top: `${blkTopPx}px`,
                            height: `${blkHeightPx}px`,
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                          }}
                          className="group absolute z-20 block px-0.5"
                        >
                          {/* Buffer halo */}
                          <div
                            className={`h-full w-full rounded-lg border ${
                              hasOverlap
                                ? "border-amber-400 bg-amber-200/60"
                                : "border-emerald-400 bg-emerald-200/50"
                            }`}
                          />
                          {/* Core recording window */}
                          <div
                            style={{
                              top: `${Math.max(0, mainTopPx - blkTopPx)}px`,
                              height: `${Math.min(blkHeightPx, mainHeightPx)}px`,
                            }}
                            className={`absolute inset-x-0.5 overflow-hidden rounded-md px-1.5 py-0.5 text-[10px] font-bold text-white shadow-xs transition ${
                              hasOverlap
                                ? "border border-amber-800 bg-amber-600 group-hover:bg-amber-700"
                                : "border border-emerald-800 bg-emerald-600 group-hover:bg-emerald-700"
                            }`}
                          >
                            <div className="flex items-center gap-1 truncate">
                              {hasOverlap && (
                                <AlertTriangle className="h-3 w-3 shrink-0" />
                              )}
                              <span className="truncate">
                                {r.team ? `[${r.team.name}] ` : ""}
                                {r.title}
                              </span>
                            </div>
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
