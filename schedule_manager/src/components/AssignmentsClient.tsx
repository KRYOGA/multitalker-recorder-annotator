"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { jstDateTimeToUtc } from "@/lib/jst";

type Role = "PRIMARY" | "SECOND";
const ROLES: { key: Role; label: string }[] = [
  { key: "PRIMARY", label: "1人目" },
  { key: "SECOND", label: "2人目" },
];
const STATUS_LABEL: Record<string, string> = {
  ASSIGNED: "未着手",
  IN_PROGRESS: "作業中",
  DONE: "完了",
};

interface Assignment {
  id: string;
  role: Role;
  userId: string;
  userName: string;
  status: string;
  dueAt: string | null;
  segments: number;
  done: number;
  minutes: number;
}

interface Session {
  id: string;
  label: string;
  date: string | null;
  speakerIds: string[];
  assignments: Assignment[];
}

export function AssignmentsClient({
  sessions,
  annotators,
}: {
  sessions: Session[];
  annotators: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, { userId: string; dueAt: string }>>({});

  const call = async (key: string, url: string, init: RequestInit) => {
    setBusy(key);
    setErrorMsg(null);
    try {
      const res = await fetch(url, init);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "操作に失敗しました。");
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "操作に失敗しました。");
    } finally {
      setBusy(null);
    }
  };

  const assign = (session: Session, role: Role) => {
    const key = `${session.id}:${role}`;
    const d = draft[key];
    if (!d?.userId) return setErrorMsg("担当者を選んでください。");
    return call(key, "/api/admin/assignments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recordingId: session.id,
        userId: d.userId,
        role,
        ...(d.dueAt ? { dueAt: jstDateTimeToUtc(d.dueAt, "24:00").toISOString() } : {}),
      }),
    });
  };

  const cancel = (a: Assignment) => {
    if (!window.confirm(`${a.userName} さんの割り当てを取り消しますか？`)) return;
    return call(a.id, `/api/admin/assignments/${a.id}`, { method: "DELETE" });
  };

  if (sessions.length === 0)
    return (
      <p className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
        録音が完了したセッションはまだありません。
      </p>
    );

  return (
    <div className="space-y-3">
      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {errorMsg}
        </div>
      )}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <table className="w-full min-w-[720px] text-left text-xs sm:text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
            <tr>
              <th className="px-4 py-3">セッション</th>
              {ROLES.map((r) => (
                <th key={r.key} className="px-4 py-3">
                  {r.label}（{r.key}）
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {sessions.map((s) => (
              <tr key={s.id} className="align-top">
                <td className="px-4 py-3">
                  <div className="font-semibold text-slate-900">{s.label}</div>
                  {s.date && <div className="text-[11px] text-slate-500">録音日 {s.date}</div>}
                </td>
                {ROLES.map((r) => {
                  const a = s.assignments.find((x) => x.role === r.key);
                  const key = `${s.id}:${r.key}`;
                  if (a)
                    return (
                      <td key={r.key} className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{a.userName}</div>
                        <div className="text-[11px] text-slate-500">
                          {STATUS_LABEL[a.status] ?? a.status} · {a.done}/{a.segments} 区間 ·{" "}
                          {Math.round(a.minutes)} 分{a.dueAt && ` · 期限 ${a.dueAt}`}
                        </div>
                        <button
                          type="button"
                          disabled={busy === a.id}
                          onClick={() => cancel(a)}
                          className="mt-1.5 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          取り消す
                        </button>
                      </td>
                    );
                  // Speakers and whoever holds the other role cannot take this one.
                  const taken = new Set([...s.speakerIds, ...s.assignments.map((x) => x.userId)]);
                  const choices = annotators.filter((u) => !taken.has(u.id));
                  const d = draft[key] ?? { userId: "", dueAt: "" };
                  return (
                    <td key={r.key} className="space-y-1.5 px-4 py-3">
                      <select
                        aria-label={`${s.label} ${r.label}の担当者`}
                        value={d.userId}
                        onChange={(e) => setDraft((p) => ({ ...p, [key]: { ...d, userId: e.target.value } }))}
                        className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                      >
                        <option value="">担当者を選ぶ</option>
                        {choices.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                      </select>
                      <div className="flex gap-1.5">
                        <input
                          type="date"
                          aria-label={`${s.label} ${r.label}の期限`}
                          value={d.dueAt}
                          onChange={(e) => setDraft((p) => ({ ...p, [key]: { ...d, dueAt: e.target.value } }))}
                          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2 py-1 text-xs"
                        />
                        <button
                          type="button"
                          disabled={busy === key}
                          onClick={() => assign(s, r.key)}
                          className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                        >
                          割り当てる
                        </button>
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
