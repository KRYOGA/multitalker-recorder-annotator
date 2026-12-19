"use client";

import { NotificationStatus, NotificationType } from "@prisma/client";
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  Clock,
  Mail,
  Play,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  formatJstDateLabel,
  utcToJstDateStr,
  utcToJstTimeStr,
} from "@/lib/jst";

export interface NotificationLogRow {
  id: string;
  recordingId: string;
  recordingTitle: string;
  type: NotificationType;
  status: NotificationStatus;
  recipients: string;
  subject: string;
  errorMessage: string | null;
  sentAt: string;
}

const TYPE_LABELS: Record<NotificationType, string> = {
  BOOKING_CONFIRMED: "日程確定",
  BOOKING_RESCHEDULED: "日程変更",
  BOOKING_CANCELLED: "予約キャンセル",
  RECORDING_ABORTED: "Recording中止",
  REMINDER_24H: "24時間前リマインダー",
  REMINDER_1H: "1時間前リマインダー",
};

const STATUS_STYLE: Record<
  NotificationStatus,
  { label: string; className: string }
> = {
  SENT: {
    label: "送信済み",
    className: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  SKIPPED: {
    label: "スキップ",
    className: "bg-amber-50 text-amber-800 border-amber-200",
  },
  FAILED: {
    label: "失敗",
    className: "bg-red-50 text-red-700 border-red-200",
  },
};

export function NotificationsClient({
  smtpConfigured,
  cronSecretConfigured,
  logs,
}: {
  smtpConfigured: boolean;
  cronSecretConfigured: boolean;
  logs: NotificationLogRow[];
}) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleRunReminders = async () => {
    setRunning(true);
    setRunResult(null);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/cron/reminders", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? "リマインダー実行に失敗しました。");
      }
      setRunResult(
        `チェック完了（対象 ${data.checkedCount}件 / 送信 ${data.sentCount}件 / スキップ ${data.skippedCount}件 / 失敗 ${data.failedCount}件）`,
      );
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "実行に失敗しました。");
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Status & Setup Summary */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
              <Mail className="h-4 w-4 text-indigo-600" />
              メール送信設定（SMTP / .ics添付）
            </h2>
            {smtpConfigured ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" />
                設定済み
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                <AlertCircle className="h-3.5 w-3.5" />
                未設定（スキップモード）
              </span>
            )}
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-600">
            {smtpConfigured
              ? "確定・変更・キャンセル／中止時およびリマインダー時に、対象参加者へ .ics 添付メールを自動送信します。"
              : "現在 .env に SMTP_HOST / SMTP_USER / SMTP_PASS が未設定のため、予約操作は正常に完了しつつメール送信はスキップ（ログ記録のみ）されます。Gmail アプリパスワードを設定すると実送信されます。"}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
              <Clock className="h-4 w-4 text-indigo-600" />
              自動リマインダー（24時間前・1時間前）
            </h2>
            <button
              type="button"
              disabled={running}
              onClick={handleRunReminders}
              className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {running ? "実行中..." : "今すぐチェック実行"}
            </button>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-600">
            定期実行用エンドポイント：
            <code className="mx-1 rounded bg-slate-100 px-1.5 py-0.5 text-[11px]">
              GET /api/cron/reminders
            </code>
            を外部Cron（GitHub Actions / cron-job.org 等）から10分おきに呼び出してください。
            {!cronSecretConfigured &&
              "（※本番では .env に CRON_SECRET を設定し Bearer トークンで保護してください）"}
          </p>
        </div>
      </div>

      {runResult && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
          {runResult}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {errorMsg}
        </div>
      )}

      {/* Notification Logs Table */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <Bell className="h-4 w-4 text-indigo-600" />
            送信履歴（直近{logs.length}件）
          </h2>
        </div>

        {logs.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            通知ログはまだありません。Recordingの日程確定やリマインダー実行を行うとここに記録されます。
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">日時 (JST)</th>
                  <th className="px-4 py-2.5">種別</th>
                  <th className="px-4 py-2.5">Recording</th>
                  <th className="px-4 py-2.5">宛先</th>
                  <th className="px-4 py-2.5">状態</th>
                  <th className="px-4 py-2.5">備考</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((log) => {
                  const dt = new Date(log.sentAt);
                  const st = STATUS_STYLE[log.status];
                  return (
                    <tr key={log.id} className="hover:bg-slate-50/70">
                      <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">
                        {formatJstDateLabel(utcToJstDateStr(dt))}{" "}
                        {utcToJstTimeStr(dt)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 font-semibold text-slate-800">
                        {TYPE_LABELS[log.type]}
                      </td>
                      <td className="px-4 py-2.5">
                        <Link
                          href={`/recordings/${log.recordingId}`}
                          className="font-semibold text-indigo-700 hover:underline"
                        >
                          {log.recordingTitle}
                        </Link>
                      </td>
                      <td className="max-w-[200px] truncate px-4 py-2.5 text-slate-600">
                        {log.recipients || "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5">
                        <span
                          className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${st.className}`}
                        >
                          {st.label}
                        </span>
                      </td>
                      <td className="max-w-[240px] truncate px-4 py-2.5 text-slate-500">
                        {log.errorMessage ?? "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
