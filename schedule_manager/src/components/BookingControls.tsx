"use client";

import { RecordingStatus } from "@prisma/client";
import { Ban, CalendarCheck2, RotateCcw, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  getJstTodayStr,
  jstDateTimeToUtc,
  utcToJstDateStr,
  utcToJstTimeStr,
} from "@/lib/jst";

interface BookingControlsProps {
  recordingId: string;
  title: string;
  status: RecordingStatus;
  calendarSequence: number;
  durationMinutes: number;
  beforeBufferMinutes: number;
  afterBufferMinutes: number;
  confirmedStartAt: string | null;
}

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

export function BookingControls({
  recordingId,
  title,
  status,
  calendarSequence,
  durationMinutes,
  beforeBufferMinutes,
  afterBufferMinutes,
  confirmedStartAt,
}: BookingControlsProps) {
  const router = useRouter();
  const initialDate = confirmedStartAt
    ? utcToJstDateStr(new Date(confirmedStartAt))
    : getJstTodayStr();
  const initialTime = confirmedStartAt
    ? utcToJstTimeStr(new Date(confirmedStartAt))
    : "10:00";

  const [dateStr, setDateStr] = useState(initialDate);
  const [timeStr, setTimeStr] = useState(initialTime);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const preview = useMemo(() => {
    try {
      const start = jstDateTimeToUtc(dateStr, timeStr);
      const end = new Date(start.getTime() + durationMinutes * 60_000);
      const blkStart = new Date(start.getTime() - beforeBufferMinutes * 60_000);
      const blkEnd = new Date(end.getTime() + afterBufferMinutes * 60_000);
      return {
        main: `${utcToJstTimeStr(start)} 〜 ${utcToJstTimeStr(end)}`,
        buffered: `${utcToJstTimeStr(blkStart)} 〜 ${utcToJstTimeStr(blkEnd)}`,
      };
    } catch {
      return null;
    }
  }, [dateStr, timeStr, durationMinutes, beforeBufferMinutes, afterBufferMinutes]);

  const handleManualConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const startAt = jstDateTimeToUtc(dateStr, timeStr).toISOString();
      const urgent = Date.parse(startAt) - Date.now() < 12 * 3600000;
      const directlyConfirmed = urgent && window.confirm("開始まで12時間未満です。参加者全員に直接確認しましたか？");
      if (urgent && !directlyConfirmed) return;
      const res = await fetch(`/api/recordings/${recordingId}/booking`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // directlyConfirmed still allows the under-12-hour exception.
        body: JSON.stringify({
          startAt,
          directlyConfirmed,
          expectedStatus: status,
          expectedSequence: calendarSequence,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? "予約の確定に失敗しました。");
      }
      setInfoMsg("日程を確定しました。");
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "確定に失敗しました。");
    } finally {
      setBusy(false);
    }
  };

  const handleCancelBooking = async () => {
    const ok = window.confirm(
      `「${title}」の確定済み日程をキャンセルし、未確定（調整中）に戻しますか？`,
    );
    if (!ok) return;

    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const res = await fetch(`/api/recordings/${recordingId}/booking`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedSequence: calendarSequence }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? "予約キャンセルに失敗しました。");
      }
      setInfoMsg(
        `予約をキャンセルし、日程調整中に戻しました`,
      );
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "操作に失敗しました。");
    } finally {
      setBusy(false);
    }
  };

  const handleStatusChange = async (nextStatus: "CANCELLED" | "DRAFT") => {
    const msg =
      nextStatus === "CANCELLED"
        ? `「${title}」を中止（終了扱い）にしますか？確定済みの日程がある場合は解除されます。`
        : `「${title}」を日程調整中（再開）に戻しますか？`;
    if (!window.confirm(msg)) return;

    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const res = await fetch(`/api/recordings/${recordingId}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? "ステータス変更に失敗しました。");
      }
      setInfoMsg(
        nextStatus === "CANCELLED"
          ? `Recordingを中止にしました`
          : "Recordingを日程調整中に戻しました。",
      );
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "操作に失敗しました。");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <CalendarCheck2 className="h-4 w-4 text-indigo-600" />
            管理者による予約確定・変更・キャンセル
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            開始まで12時間未満の手動確定には全員への直接確認が必要です。空き時間と休憩の条件は変わりません。
          </p>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {errorMsg}
        </div>
      )}

      {infoMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
          {infoMsg}
        </div>
      )}

      {status !== RecordingStatus.CANCELLED && (
        <form
          onSubmit={handleManualConfirm}
          className="rounded-xl border border-slate-200 bg-slate-50/70 p-4"
        >
          <div className="mb-3 text-xs font-bold text-slate-700">
            {status === RecordingStatus.CONFIRMED
              ? "手動指定で日程を変更"
              : "手動指定で日時を確定（例外対応）"}
          </div>

          <div className="grid gap-3 sm:grid-cols-3 sm:items-end">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                開催日（JST）
              </label>
              <input
                type="date"
                required
                value={dateStr}
                onChange={(e) => setDateStr(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                本番開始時刻（5分刻み）
              </label>
              <select
                value={timeStr}
                onChange={(e) => setTimeStr(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm focus:border-indigo-500 focus:outline-none"
              >
                {FIVE_MINUTE_TIMES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-50"
            >
              {busy
                ? "処理中..."
                : status === RecordingStatus.CONFIRMED
                  ? "この日時に変更"
                  : "この日時で確定"}
            </button>
          </div>

          {preview && (
            <div className="mt-2.5 text-[11px] text-slate-600">
              本番：<strong>{preview.main}</strong> ／ 次の録音まで5分以上休憩
            </div>
          )}
        </form>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
        {status === RecordingStatus.CONFIRMED && (
          <button
            type="button"
            disabled={busy}
            onClick={handleCancelBooking}
            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
          >
            <XCircle className="h-3.5 w-3.5" />
            予約キャンセル（未確定に戻す）
          </button>
        )}

        {status !== RecordingStatus.CANCELLED ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => handleStatusChange("CANCELLED")}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            <Ban className="h-3.5 w-3.5" />
            Recordingを中止
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => handleStatusChange("DRAFT")}
            className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            調整中に戻す（再開）
          </button>
        )}
      </div>
    </section>
  );
}
