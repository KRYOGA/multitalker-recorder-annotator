"use client";

import {
  AlertTriangle,
  Calendar,
  CalendarCheck2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Hand,
  MousePointerClick,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addJstDays,
  formatJstDateLabel,
  getJstWeekDates,
  jstDateEndExclusiveToUtc,
  jstDateStartToUtc,
  jstDateTimeToUtc,
  utcToJstDateStr,
  utcToJstEndTimeOnDate,
  utcToJstTimeStr,
} from "@/lib/jst";

interface AvailabilityItem {
  id: string;
  startAt: string;
  endAt: string;
}

interface ConfirmedRecordingItem {
  id: string;
  title: string;
  confirmedStartAt: string;
  confirmedEndAt: string;
  beforeBufferMinutes: number;
  afterBufferMinutes: number;
  location: string | null;
}

interface CoverageWarningItem {
  recordingId: string;
  title: string;
  confirmedStartAt: string;
  confirmedEndAt: string;
}

interface AvailabilityCalendarProps {
  initialToday: string;
  initialAvailabilities: AvailabilityItem[];
  initialConfirmedRecordings: ConfirmedRecordingItem[];
}

type ViewDays = 7 | 3 | 1;
type TouchMode = "scroll" | "drag";

interface DragSelection {
  dateStr: string;
  anchorSlot: number;
  currentSlot: number;
}

interface ModalState {
  mode: "create" | "edit";
  id?: string;
  dateStr: string;
  startTime: string;
  // Merged availability can end on a later day, so the end keeps its own date.
  endDateStr: string;
  endTime: string;
}

const ROW_HEIGHT_PX = 10; // 10px per 10 minutes => 60px per hour

function buildTimeOptions(includeEnd24 = false): string[] {
  const opts: string[] = [];
  for (let h = 0; h < 24; h++) {
    for (let m = 0; m < 60; m += 10) {
      opts.push(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
    }
  }
  if (includeEnd24) {
    opts.push("24:00");
  }
  return opts;
}

const START_TIME_OPTIONS = buildTimeOptions(false);
const END_TIME_OPTIONS = buildTimeOptions(true).slice(1); // 00:10 .. 24:00

function slotIndexToTimeStr(slotIndex: number): string {
  const totalMinutes = slotIndex * 10;
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function getTimeMinutesOnDate(
  timestampIso: string,
  dateStr: string,
): { startMin: number; endMin?: never } | number {
  const d = new Date(timestampIso);
  const dayStart = jstDateStartToUtc(dateStr).getTime();
  return Math.round((d.getTime() - dayStart) / 60_000);
}

export function AvailabilityCalendar({
  initialToday,
  initialAvailabilities,
  initialConfirmedRecordings,
}: AvailabilityCalendarProps) {
  const [anchorDate, setAnchorDate] = useState(initialToday);
  const [viewDays, setViewDays] = useState<ViewDays>(7);
  const [fullDay, setFullDay] = useState(false);
  const [touchMode, setTouchMode] = useState<TouchMode>("scroll");

  const [availabilities, setAvailabilities] = useState<AvailabilityItem[]>(
    initialAvailabilities,
  );
  const [confirmedRecordings, setConfirmedRecordings] = useState<
    ConfirmedRecordingItem[]
  >(initialConfirmedRecordings);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [coverageWarnings, setCoverageWarnings] = useState<
    CoverageWarningItem[]
  >([]);

  const [dragSelection, setDragSelection] = useState<DragSelection | null>(null);
  const [modal, setModal] = useState<ModalState | null>(null);

  const columnRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Default to 3-day view on mobile screens for comfortable thumb dragging
  useEffect(() => {
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setViewDays(3);
    }
  }, []);

  const visibleDates = useMemo(() => {
    if (viewDays === 7) {
      return getJstWeekDates(anchorDate);
    }
    return Array.from({ length: viewDays }, (_, i) => addJstDays(anchorDate, i));
  }, [anchorDate, viewDays]);

  const startHour = fullDay ? 0 : 8;
  const endHour = fullDay ? 24 : 22;
  const startSlot = startHour * 6;
  const endSlot = endHour * 6;
  const totalRows = endSlot - startSlot;
  const gridHeightPx = totalRows * ROW_HEIGHT_PX;

  const fetchRange = useCallback(async (fromStr: string, toStr: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/availabilities?from=${encodeURIComponent(fromStr)}&to=${encodeURIComponent(toStr)}`,
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? "データの取得に失敗しました。");
      }
      const data = await res.json();
      setAvailabilities(data.availabilities ?? []);
      setConfirmedRecordings(data.confirmedRecordings ?? []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "通信エラーが発生しました。");
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshVisible = useCallback(() => {
    const from = visibleDates[0];
    const to = visibleDates[visibleDates.length - 1];
    return fetchRange(from, to);
  }, [visibleDates, fetchRange]);

  const isFirstRender = useRef(true);
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    refreshVisible();
  }, [refreshVisible]);

  const shiftDates = (direction: -1 | 1) => {
    const step = viewDays === 7 ? 7 : viewDays;
    setAnchorDate((prev) => addJstDays(prev, direction * step));
  };

  const clientYToSlot = (dateStr: string, clientY: number): number => {
    const el = columnRefs.current[dateStr];
    if (!el) return startSlot;
    const rect = el.getBoundingClientRect();
    const relY = Math.max(0, Math.min(rect.height - 1, clientY - rect.top));
    const rowOffset = Math.floor(relY / ROW_HEIGHT_PX);
    return Math.max(startSlot, Math.min(endSlot - 1, startSlot + rowOffset));
  };

  const createSlot = async (
    dateStr: string,
    startTime: string,
    endTime: string,
  ) => {
    setSaving(true);
    setErrorMsg(null);
    try {
      const startAt = jstDateTimeToUtc(dateStr, startTime).toISOString();
      const endAt = jstDateTimeToUtc(dateStr, endTime).toISOString();
      const res = await fetch("/api/availabilities", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ startAt, endAt }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? "登録に失敗しました。");
      }
      await refreshVisible();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "登録に失敗しました。");
    } finally {
      setSaving(false);
    }
  };

  const handleColumnPointerDown = (
    dateStr: string,
    e: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (e.pointerType !== "mouse" && touchMode !== "drag") {
      return;
    }
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const slot = clientYToSlot(dateStr, e.clientY);
    setDragSelection({ dateStr, anchorSlot: slot, currentSlot: slot });
  };

  const handleColumnPointerMove = (
    dateStr: string,
    e: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (!dragSelection || dragSelection.dateStr !== dateStr) return;
    const slot = clientYToSlot(dateStr, e.clientY);
    setDragSelection((prev) =>
      prev && prev.dateStr === dateStr ? { ...prev, currentSlot: slot } : prev,
    );
  };

  const handleColumnPointerUp = async (
    dateStr: string,
    e: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (!dragSelection || dragSelection.dateStr !== dateStr) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const minSlot = Math.min(dragSelection.anchorSlot, dragSelection.currentSlot);
    const maxSlotExclusive =
      Math.max(dragSelection.anchorSlot, dragSelection.currentSlot) + 1;
    setDragSelection(null);

    if ((maxSlotExclusive - minSlot) * 10 < 20) {
      setErrorMsg("参加可能日時は20分以上で登録してください。");
      return;
    }

    const startTime = slotIndexToTimeStr(minSlot);
    const endTime = slotIndexToTimeStr(maxSlotExclusive);
    await createSlot(dateStr, startTime, endTime);
  };

  const handleModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modal) return;
    setSaving(true);
    setErrorMsg(null);

    try {
      const startDate = jstDateTimeToUtc(modal.dateStr, modal.startTime);
      const endDate = jstDateTimeToUtc(modal.endDateStr, modal.endTime);
      const diffMs = endDate.getTime() - startDate.getTime();
      if (diffMs <= 0) {
        throw new Error("終了時刻は開始時刻より後に設定してください。");
      }
      if (diffMs < 20 * 60 * 1000) {
        throw new Error("参加可能日時は20分以上で登録してください。");
      }
      const startAt = startDate.toISOString();
      const endAt = endDate.toISOString();

      const url =
        modal.mode === "create"
          ? "/api/availabilities"
          : `/api/availabilities/${modal.id}`;
      const method = modal.mode === "create" ? "POST" : "PATCH";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ startAt, endAt }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? "保存に失敗しました。");
      }
      if (Array.isArray(data.warnings) && data.warnings.length > 0) {
        setCoverageWarnings(data.warnings);
      }
      setModal(null);
      await refreshVisible();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "保存に失敗しました。");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSlot = async () => {
    if (!modal || modal.mode !== "edit" || !modal.id) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/availabilities/${modal.id}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? "削除に失敗しました。");
      }
      if (Array.isArray(data.warnings) && data.warnings.length > 0) {
        setCoverageWarnings(data.warnings);
      }
      setModal(null);
      await refreshVisible();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "削除に失敗しました。");
    } finally {
      setSaving(false);
    }
  };

  const openEditModal = (item: AvailabilityItem) => {
    const startDate = new Date(item.startAt);
    const endDate = new Date(item.endAt);
    const dateStr = utcToJstDateStr(startDate);
    // The day holding the last minute, so an end at midnight reads as 24:00.
    const endDateStr = utcToJstDateStr(new Date(endDate.getTime() - 1));
    setModal({
      mode: "edit",
      id: item.id,
      dateStr,
      startTime: utcToJstTimeStr(startDate),
      endDateStr,
      endTime: utcToJstEndTimeOnDate(endDate, endDateStr),
    });
  };

  const hours = useMemo(
    () => Array.from({ length: endHour - startHour }, (_, i) => startHour + i),
    [startHour, endHour],
  );

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => shiftDates(-1)}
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
              onClick={() => shiftDates(1)}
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

            <button
              type="button"
              onClick={() =>
                setModal({
                  mode: "create",
                  dateStr: visibleDates[0],
                  startTime: "10:00",
                  endDateStr: visibleDates[0],
                  endTime: "12:00",
                })
              }
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              <Plus className="h-3.5 w-3.5" />
              時間帯を追加
            </button>
          </div>
        </div>

        {/* Mobile touch-mode switch + Legend */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
          <div className="flex items-center gap-2 md:hidden">
            <span className="text-[11px] font-medium text-slate-500">
              スマホ操作:
            </span>
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setTouchMode("scroll")}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold ${
                  touchMode === "scroll"
                    ? "bg-white text-slate-900 shadow-2xs"
                    : "text-slate-600"
                }`}
              >
                <Hand className="h-3 w-3" />
                スクロール
              </button>
              <button
                type="button"
                onClick={() => setTouchMode("drag")}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold ${
                  touchMode === "drag"
                    ? "bg-indigo-600 text-white shadow-2xs"
                    : "text-slate-600"
                }`}
              >
                <MousePointerClick className="h-3 w-3" />
                ドラッグ登録
              </button>
            </div>
          </div>

          <p className="hidden text-xs text-slate-500 md:block">
            カレンダー上をドラッグして10分刻み・20分以上で参加可能日時を登録できます（既存枠をクリックで編集・削除）。
          </p>

          <div className="flex items-center gap-3 text-[11px] text-slate-600">
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-xs bg-indigo-500" />
              参加可能枠
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-xs bg-emerald-600" />
              確定Recording
            </span>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {errorMsg}
        </div>
      )}

      {coverageWarnings.length > 0 && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div className="space-y-1.5">
                <p className="font-bold">
                  この変更により、以下の確定済みRecordingが参加可能日時でカバーされなくなりました。
                </p>
                <p className="text-amber-900">
                  確定済みの予定自体は維持されています。日程変更が必要な場合は管理者へ連絡してください。
                </p>
                <ul className="list-disc space-y-1 pl-4 font-semibold">
                  {coverageWarnings.map((w) => {
                    const s = new Date(w.confirmedStartAt);
                    const e = new Date(w.confirmedEndAt);
                    const dStr = utcToJstDateStr(s);
                    return (
                      <li key={w.recordingId}>
                        <Link
                          href={`/recordings/${w.recordingId}`}
                          className="underline hover:text-indigo-700"
                        >
                          {w.title}
                        </Link>
                        （{formatJstDateLabel(dStr)} {utcToJstTimeStr(s)}〜
                        {utcToJstTimeStr(e)}）
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setCoverageWarnings([])}
              aria-label="警告を閉じる"
              className="rounded-lg p-1 text-amber-700 hover:bg-amber-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Calendar Grid */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        {/* Header Row */}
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
            {visibleDates.map((dateStr) => {
              const isToday = dateStr === initialToday;
              return (
                <div
                  key={dateStr}
                  className={`border-r border-slate-200 py-2 text-center text-xs font-semibold last:border-r-0 ${
                    isToday ? "bg-indigo-50/70 text-indigo-700" : "text-slate-700"
                  }`}
                >
                  {formatJstDateLabel(dateStr)}
                </div>
              );
            })}
          </div>
        </div>

        {/* Scrollable Time Grid */}
        <div className="relative max-h-[65vh] overflow-y-auto select-none">
          {(loading || saving) && (
            <div className="pointer-events-none absolute right-3 top-2 z-20 rounded-full bg-slate-900/80 px-2.5 py-1 text-[11px] font-medium text-white">
              {saving ? "保存中..." : "読込中..."}
            </div>
          )}

          <div className="flex" style={{ height: `${gridHeightPx}px` }}>
            {/* Time Axis */}
            <div className="relative w-12 shrink-0 border-r border-slate-200 bg-slate-50/40 sm:w-14">
              {hours.map((h) => {
                const topPx = (h - startHour) * 60;
                return (
                  <div
                    key={h}
                    className="absolute inset-x-0 pr-1.5 text-right text-[10px] font-medium text-slate-400"
                    style={{ top: `${topPx}px` }}
                  >
                    <span className="-translate-y-2 inline-block">
                      {String(h).padStart(2, "0")}:00
                    </span>
                  </div>
                );
              })}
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

                const dayAvails = availabilities.filter((a) => {
                  const s = new Date(a.startAt).getTime();
                  const e = new Date(a.endAt).getTime();
                  return s < dayEndMs && e > dayStartMs;
                });

                const dayConfirmed = confirmedRecordings.filter((r) => {
                  const s = new Date(r.confirmedStartAt).getTime();
                  const e = new Date(r.confirmedEndAt).getTime();
                  return s < dayEndMs && e > dayStartMs;
                });

                const activeDrag =
                  dragSelection && dragSelection.dateStr === dateStr
                    ? {
                        minSlot: Math.min(
                          dragSelection.anchorSlot,
                          dragSelection.currentSlot,
                        ),
                        maxSlot: Math.max(
                          dragSelection.anchorSlot,
                          dragSelection.currentSlot,
                        ),
                      }
                    : null;

                return (
                  <div
                    key={dateStr}
                    ref={(el) => {
                      columnRefs.current[dateStr] = el;
                    }}
                    onPointerDown={(e) => handleColumnPointerDown(dateStr, e)}
                    onPointerMove={(e) => handleColumnPointerMove(dateStr, e)}
                    onPointerUp={(e) => handleColumnPointerUp(dateStr, e)}
                    onPointerCancel={() => setDragSelection(null)}
                    className={`relative border-r border-slate-200 last:border-r-0 ${
                      touchMode === "drag"
                        ? "touch-none cursor-crosshair bg-indigo-50/15"
                        : "cursor-crosshair"
                    }`}
                  >
                    {/* Hour & 30-min lines */}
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

                    {/* Availability blocks */}
                    {dayAvails.map((a) => {
                      const rawStartMin = Math.max(
                        startHour * 60,
                        Number(getTimeMinutesOnDate(a.startAt, dateStr)),
                      );
                      const rawEndMin = Math.min(
                        endHour * 60,
                        Number(getTimeMinutesOnDate(a.endAt, dateStr)),
                      );
                      if (rawEndMin <= rawStartMin) return null;

                      const topPx = ((rawStartMin - startHour * 60) / 10) * ROW_HEIGHT_PX;
                      const heightPx = Math.max(
                        ROW_HEIGHT_PX,
                        ((rawEndMin - rawStartMin) / 10) * ROW_HEIGHT_PX,
                      );

                      const startLabel = utcToJstTimeStr(new Date(a.startAt));
                      const endLabel = utcToJstEndTimeOnDate(
                        new Date(a.endAt),
                        dateStr,
                      );

                      return (
                        <button
                          key={a.id}
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditModal(a);
                          }}
                          style={{ top: `${topPx}px`, height: `${heightPx}px` }}
                          className="absolute inset-x-1 z-10 overflow-hidden rounded-lg border border-indigo-400 bg-indigo-500/85 px-1.5 py-0.5 text-left text-[10px] font-semibold text-white shadow-xs transition hover:bg-indigo-600"
                        >
                          <div className="truncate">
                            {startLabel}–{endLabel}
                          </div>
                        </button>
                      );
                    })}

                    {/* Confirmed Recordings (Read-only overlay) */}
                    {dayConfirmed.map((r) => {
                      const rawStartMin = Math.max(
                        startHour * 60,
                        Number(getTimeMinutesOnDate(r.confirmedStartAt, dateStr)),
                      );
                      const rawEndMin = Math.min(
                        endHour * 60,
                        Number(getTimeMinutesOnDate(r.confirmedEndAt, dateStr)),
                      );
                      if (rawEndMin <= rawStartMin) return null;

                      const topPx = ((rawStartMin - startHour * 60) / 10) * ROW_HEIGHT_PX;
                      const heightPx = Math.max(
                        ROW_HEIGHT_PX * 2,
                        ((rawEndMin - rawStartMin) / 10) * ROW_HEIGHT_PX,
                      );

                      return (
                        <div
                          key={r.id}
                          onPointerDown={(e) => e.stopPropagation()}
                          style={{ top: `${topPx}px`, height: `${heightPx}px` }}
                          className="pointer-events-auto absolute inset-x-1 z-20 overflow-hidden rounded-lg border border-emerald-700 bg-emerald-600/95 px-1.5 py-0.5 text-[10px] font-semibold text-white shadow-xs"
                        >
                          <div className="truncate">確定: {r.title}</div>
                        </div>
                      );
                    })}

                    {/* Active drag preview */}
                    {activeDrag && (() => {
                      const durationMins =
                        (activeDrag.maxSlot - activeDrag.minSlot + 1) * 10;
                      const isTooShort = durationMins < 20;
                      return (
                        <div
                          style={{
                            top: `${(activeDrag.minSlot - startSlot) * ROW_HEIGHT_PX}px`,
                            height: `${(activeDrag.maxSlot - activeDrag.minSlot + 1) * ROW_HEIGHT_PX}px`,
                          }}
                          className={`pointer-events-none absolute inset-x-1 z-30 rounded-lg border-2 px-1.5 py-0.5 text-[10px] font-bold ${
                            isTooShort
                              ? "border-amber-500 bg-amber-300/45 text-amber-950"
                              : "border-indigo-600 bg-indigo-400/40 text-indigo-950"
                          }`}
                        >
                          {slotIndexToTimeStr(activeDrag.minSlot)}–
                          {slotIndexToTimeStr(activeDrag.maxSlot + 1)}
                          {isTooShort && " (20分未満)"}
                        </div>
                      );
                    })()}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Visible Period List */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <Calendar className="h-4 w-4 text-indigo-600" />
            表示中の登録済み時間帯（{availabilities.length}件）
          </h2>
        </div>
        {availabilities.length === 0 ? (
          <p className="text-xs text-slate-500">
            この期間に登録された参加可能日時はまだありません。カレンダー上をドラッグするか「時間帯を追加」から登録してください。
          </p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {availabilities.map((a) => {
              const s = new Date(a.startAt);
              const e = new Date(a.endAt);
              const dStr = utcToJstDateStr(s);
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => openEditModal(a)}
                  className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs transition hover:border-indigo-300 hover:bg-indigo-50/40"
                >
                  <div>
                    <span className="font-semibold text-slate-800">
                      {formatJstDateLabel(dStr)}
                    </span>
                    <span className="ml-2 text-slate-600">
                      {utcToJstTimeStr(s)} 〜 {utcToJstEndTimeOnDate(e, dStr)}
                    </span>
                  </div>
                  <span className="text-[11px] font-semibold text-indigo-600">
                    編集
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Confirmed Recordings in Visible Period */}
      {confirmedRecordings.length > 0 && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4">
          <h2 className="mb-3 flex items-center gap-1.5 text-sm font-bold text-emerald-900">
            <CalendarCheck2 className="h-4 w-4 text-emerald-700" />
            参加予定の確定済みRecording（{confirmedRecordings.length}件）
          </h2>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {confirmedRecordings.map((r) => {
              const s = new Date(r.confirmedStartAt);
              const e = new Date(r.confirmedEndAt);
              const dStr = utcToJstDateStr(s);
              return (
                <Link
                  key={r.id}
                  href={`/recordings/${r.id}`}
                  className="rounded-xl border border-emerald-200 bg-white px-3 py-2 text-xs transition hover:border-emerald-400"
                >
                  <div className="truncate font-bold text-slate-900">
                    {r.title}
                  </div>
                  <div className="mt-0.5 text-emerald-800">
                    {formatJstDateLabel(dStr)} {utcToJstTimeStr(s)}〜
                    {utcToJstTimeStr(e)}
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      {modal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4">
          <div className="w-full max-w-md rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {modal.mode === "create"
                  ? "参加可能日時を追加"
                  : "参加可能日時を編集"}
              </h3>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleModalSubmit} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  開始日（JST）
                </label>
                <input
                  type="date"
                  required
                  value={modal.dateStr}
                  onChange={(e) => {
                    const next = e.target.value;
                    if (!next) return;
                    setModal((m) =>
                      m
                        ? {
                            ...m,
                            dateStr: next,
                            // Move the end by the same number of days.
                            endDateStr: addJstDays(
                              m.endDateStr,
                              Math.round(
                                (jstDateStartToUtc(next).getTime() -
                                  jstDateStartToUtc(m.dateStr).getTime()) /
                                  86400000,
                              ),
                            ),
                          }
                        : m,
                    );
                  }}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  終了日（JST）
                </label>
                <input
                  type="date"
                  required
                  value={modal.endDateStr}
                  onChange={(e) =>
                    setModal((m) =>
                      m && e.target.value
                        ? { ...m, endDateStr: e.target.value }
                        : m,
                    )
                  }
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    開始時刻
                  </label>
                  <select
                    value={modal.startTime}
                    onChange={(e) =>
                      setModal((m) =>
                        m ? { ...m, startTime: e.target.value } : m,
                      )
                    }
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  >
                    {START_TIME_OPTIONS.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    終了時刻
                  </label>
                  <select
                    value={modal.endTime}
                    onChange={(e) =>
                      setModal((m) => (m ? { ...m, endTime: e.target.value } : m))
                    }
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  >
                    {END_TIME_OPTIONS.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2">
                {modal.mode === "edit" ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleDeleteSlot}
                    className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    削除
                  </button>
                ) : (
                  <div />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setModal(null)}
                    className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    キャンセル
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {saving ? "保存中..." : "保存"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
