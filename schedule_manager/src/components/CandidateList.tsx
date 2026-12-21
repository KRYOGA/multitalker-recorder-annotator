"use client";

import { RecordingStatus } from "@prisma/client";
import {
  AlertTriangle,
  CalendarCheck2,
  ChevronDown,
  ChevronUp,
  Clock,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  formatJstDateLabel,
  formatMinutesAsDuration,
  utcToJstDateStr,
  utcToJstTimeStr,
} from "@/lib/jst";
import { AnnotatedCandidateSlot } from "@/lib/recording-service";
import { CandidateWindow } from "@/lib/scheduling";

interface CandidateListProps {
  recordingId: string;
  recordingStatus: RecordingStatus;
  calendarSequence: number;
  isAdmin: boolean;
  commonWindows: CandidateWindow[];
  candidates: AnnotatedCandidateSlot[];
  durationMinutes: number;
  beforeBufferMinutes: number;
  afterBufferMinutes: number;
  participantsWithZeroAvailability: string[];
}

export function CandidateList({
  recordingId,
  recordingStatus,
  calendarSequence,
  isAdmin,
  commonWindows,
  candidates,
  participantsWithZeroAvailability,
}: CandidateListProps) {
  const router = useRouter();
  const [expandedDates, setExpandedDates] = useState<Record<string, boolean>>({});
  const [confirmingMs, setConfirmingMs] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const groupedByDate = useMemo(() => {
    const map = new Map<string, AnnotatedCandidateSlot[]>();
    for (const slot of candidates) {
      const dateStr = utcToJstDateStr(new Date(slot.recordingStartMs));
      const list = map.get(dateStr) ?? [];
      list.push(slot);
      map.set(dateStr, list);
    }
    return Array.from(map.entries());
  }, [candidates]);

  const toggleDate = (dateStr: string) => {
    setExpandedDates((prev) => ({
      ...prev,
      [dateStr]: !(prev[dateStr] ?? true),
    }));
  };

  const handleConfirmCandidate = async (slot: AnnotatedCandidateSlot) => {
    const dateLabel = formatJstDateLabel(
      utcToJstDateStr(new Date(slot.recordingStartMs)),
    );
    const recStart = utcToJstTimeStr(new Date(slot.recordingStartMs));
    const recEnd = utcToJstTimeStr(new Date(slot.recordingEndMs));

    const overlapNote =
      slot.overlappingConfirmedRecordings.length > 0
        ? `\n\n※注意：以下の確定済みRecordingと時間帯が重なっています：\n・${slot.overlappingConfirmedRecordings.map((o) => o.title).join("\n・")}`
        : "";

    const actionWord =
      recordingStatus === RecordingStatus.CONFIRMED ? "変更" : "確定";
    const ok = window.confirm(
      `${dateLabel} ${recStart}〜${recEnd} でRecordingの日程を${actionWord}しますか？${overlapNote}`,
    );
    if (!ok) return;

    setConfirmingMs(slot.blockStartMs);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/recordings/${recordingId}/booking`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          startAt: new Date(slot.recordingStartMs).toISOString(),
          // A stale list must not move a booking another admin has just
          // confirmed or moved: the API returns 409 when the status or the
          // booking revision has changed.
          expectedStatus: recordingStatus,
          expectedSequence: calendarSequence,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? "確定に失敗しました。");
      }
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "確定に失敗しました。");
    } finally {
      setConfirmingMs(null);
    }
  };

  if (candidates.length === 0) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-5">
        <h3 className="text-sm font-bold text-amber-900">
          条件に合う候補日時が見つかりませんでした
        </h3>
        <p className="mt-1.5 text-xs leading-relaxed text-amber-800">
          対象期間、開始まで12時間以上の猶予、話者4名と立ち会い管理者の予定、休憩、日次上限を確認してください。
        </p>
        {participantsWithZeroAvailability.length > 0 && (
          <p className="mt-2 text-xs font-semibold text-amber-900">
            未登録の参加者：{participantsWithZeroAvailability.join("、")}
          </p>
        )}
      </div>
    );
  }

  const canConfirmFromList =
    isAdmin && recordingStatus !== RecordingStatus.CANCELLED;

  return (
    <div className="space-y-4">
      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {errorMsg}
        </div>
      )}

      {/* Continuous Common Windows Summary */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
          <Clock className="h-4 w-4 text-indigo-600" />
          全員が連続で空いている時間帯（{commonWindows.length}枠）
        </h3>
        <div className="mt-3 flex flex-wrap gap-2">
          {commonWindows.map((w, idx) => {
            const start = new Date(w.startMs);
            const end = new Date(w.endMs);
            const dateStr = utcToJstDateStr(start);
            const mins = Math.round((w.endMs - w.startMs) / 60_000);
            return (
              <div
                key={`${w.startMs}-${idx}`}
                className="rounded-xl border border-indigo-100 bg-indigo-50/60 px-3 py-1.5 text-xs text-indigo-900"
              >
                <span className="font-semibold">
                  {formatJstDateLabel(dateStr)}
                </span>{" "}
                <span>
                  {utcToJstTimeStr(start)}〜{utcToJstTimeStr(end)}
                </span>
                <span className="ml-1.5 text-[11px] text-indigo-700">
                  ({formatMinutesAsDuration(mins)})
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* 10-minute Candidate Start Slots grouped by JST date */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <CalendarCheck2 className="h-4 w-4 text-emerald-600" />
            抽出された候補日時（5分刻み・計{candidates.length}件）
          </h3>
          {isAdmin && (
            <span className="text-[11px] text-slate-500">
              候補から直接確定できます
            </span>
          )}
        </div>

        <div className="space-y-3">
          {groupedByDate.map(([dateStr, slots]) => {
            const isExpanded = expandedDates[dateStr] ?? true;
            return (
              <div
                key={dateStr}
                className="overflow-hidden rounded-xl border border-slate-200"
              >
                <button
                  type="button"
                  onClick={() => toggleDate(dateStr)}
                  className="flex w-full items-center justify-between bg-slate-50 px-3.5 py-2.5 text-left text-xs font-bold text-slate-800 hover:bg-slate-100"
                >
                  <span>
                    {formatJstDateLabel(dateStr)}（{slots.length}件）
                  </span>
                  {isExpanded ? (
                    <ChevronUp className="h-4 w-4 text-slate-500" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-slate-500" />
                  )}
                </button>

                {isExpanded && (
                  <div className="grid gap-2.5 p-3 sm:grid-cols-2 lg:grid-cols-3">
                    {slots.map((slot) => {
                      const recStart = utcToJstTimeStr(
                        new Date(slot.recordingStartMs),
                      );
                      const recEnd = utcToJstTimeStr(
                        new Date(slot.recordingEndMs),
                      );
                      const hasOverlap =
                        slot.overlappingConfirmedRecordings.length > 0;

                      return (
                        <div
                          key={slot.blockStartMs}
                          className={`flex flex-col justify-between gap-2 rounded-xl border px-3 py-2.5 ${
                            hasOverlap
                              ? "border-amber-200 bg-amber-50/40"
                              : "border-slate-200 bg-white"
                          }`}
                        >
                          <div>
                            <div className="text-xs font-bold text-slate-900">
                              本番 {recStart} 〜 {recEnd}
                            </div>
                            {hasOverlap && (
                              <div className="mt-1.5 flex items-start gap-1 text-[11px] font-medium text-amber-800">
                                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                                <span>
                                  他Recordingと重複:{" "}
                                  {slot.overlappingConfirmedRecordings
                                    .map((o) => o.title)
                                    .join("、")}
                                </span>
                              </div>
                            )}
                          </div>

                          {canConfirmFromList && (
                            <button
                              type="button"
                              disabled={confirmingMs !== null}
                              onClick={() => handleConfirmCandidate(slot)}
                              className="w-full rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-50"
                            >
                              {confirmingMs === slot.blockStartMs
                                ? "確定中..."
                                : recordingStatus === RecordingStatus.CONFIRMED
                                  ? "この日時に変更"
                                  : "この日時で確定"}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
