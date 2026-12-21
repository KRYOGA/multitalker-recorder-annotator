"use client";

import { Layers, UsersRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { getTeamColorClasses } from "@/lib/team-colors";

export interface SelectableUser {
  id: string;
  name: string | null;
  email: string;
  role: string;
}

export interface SelectableTeam {
  id: string;
  name: string;
  color: string;
  memberIds: string[];
}

interface RecordingFormProps {
  mode: "create" | "edit";
  currentUserId: string;
  users: SelectableUser[];
  teams: SelectableTeam[];
  initialData?: {
    id: string;
    title: string;
    teamId: string | null;
    participantIds: string[];
    durationMinutes: number;
    beforeBufferMinutes: number;
    afterBufferMinutes: number;
    location: string;
    notes: string;
    searchStartDate: string;
    searchEndDate: string;
  };
}

export function RecordingForm({
  mode,
  users,
  teams,
  initialData,
}: RecordingFormProps) {
  const router = useRouter();

  const [title, setTitle] = useState(initialData?.title ?? "");
  const [teamId, setTeamId] = useState<string>(initialData?.teamId ?? "");
  const [sessionCount, setSessionCount] = useState<number>(1);
  const [participantIds, setParticipantIds] = useState<string[]>(
    initialData?.participantIds ?? [],
  );
  const durationMinutes = 20,
    beforeBufferMinutes = 0,
    afterBufferMinutes = 0;
  const [location, setLocation] = useState(initialData?.location ?? "");
  const [notes, setNotes] = useState(initialData?.notes ?? "");
  const [searchStartDate, setSearchStartDate] = useState(
    initialData?.searchStartDate ?? "",
  );
  const [searchEndDate, setSearchEndDate] = useState(
    initialData?.searchEndDate ?? "",
  );

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSelectTeam = (nextTeamId: string) => {
    setTeamId(nextTeamId);
    if (!nextTeamId) return setParticipantIds([]);
    const found = teams.find((t) => t.id === nextTeamId);
    if (found) {
      setParticipantIds(found.memberIds);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!teamId || participantIds.length !== 4) {
      setErrorMsg("4名のチームを選択してください。");
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        title,
        teamId: teamId || null,
        sessionCount: mode === "create" ? Number(sessionCount) : 1,
        participantIds,
        durationMinutes: Number(durationMinutes),
        beforeBufferMinutes: Number(beforeBufferMinutes),
        afterBufferMinutes: Number(afterBufferMinutes),
        location: location.trim() || null,
        notes: notes.trim() || null,
        searchStartDate: searchStartDate || null,
        searchEndDate: searchEndDate || null,
      };

      const url =
        mode === "create"
          ? "/api/recordings"
          : `/api/recordings/${initialData!.id}`;
      const method = mode === "create" ? "POST" : "PATCH";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? "保存に失敗しました。");
      }

      if (mode === "create" && Number(data.count) > 1) {
        router.push("/admin/bookings");
      } else {
        router.push(`/recordings/${data.id}`);
      }
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "保存に失敗しました。");
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs sm:p-6"
    >
      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
          {errorMsg}
        </div>
      )}

      {!teams.length && <p>管理画面で先に4名のチームを登録してください。</p>}
      {teams.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
          <label className="mb-2 flex items-center gap-1.5 text-xs font-bold text-slate-700">
            <UsersRound className="h-4 w-4 text-indigo-600" />
            チームを選択（必須・4名）
          </label>
          <div className="flex flex-wrap gap-2">
            {teams.map((t) => {
              const style = getTeamColorClasses(t.color);
              const selected = teamId === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  disabled={mode === "edit" || t.memberIds.length !== 4}
                  onClick={() => handleSelectTeam(t.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                    selected
                      ? `${style.badge} ring-2 ring-indigo-500 ring-offset-1`
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <span className={`h-2 w-2 rounded-full ${style.dot}`} />
                  {t.name}（{t.memberIds.length}名）
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-[11px] text-slate-500">
            {users
              .filter((u) => participantIds.includes(u.id))
              .map((u) => u.name || u.email)
              .join("・")}
          </p>
        </div>
      )}

      <div
        className={`grid gap-4 ${mode === "create" ? "sm:grid-cols-3" : ""}`}
      >
        <div className={mode === "create" ? "sm:col-span-2" : ""}>
          <label className="mb-1.5 block text-xs font-bold text-slate-700">
            タイトル <span className="text-red-500">*</span>
          </label>
          <input
            type="text"
            required
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="例：Team A 実験セッション"
            className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
          />
        </div>

        {mode === "create" && (
          <div>
            <label className="mb-1.5 flex items-center gap-1 text-xs font-bold text-slate-700">
              <Layers className="h-3.5 w-3.5 text-indigo-600" />
              作成セッション数
            </label>
            <input
              type="number"
              min={1}
              max={12}
              value={sessionCount}
              onChange={(e) => setSessionCount(Number(e.target.value) || 1)}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
            />
            {sessionCount > 1 && (
              <p className="mt-1 text-[11px] text-indigo-700">
                「{title || "タイトル"} #1」〜「#{sessionCount}」を一括作成
              </p>
            )}
          </div>
        )}
      </div>

      <p className="rounded-xl bg-indigo-50 p-4 text-sm text-indigo-900">
        話者4名・録音20分・休憩5分以上。立ち会い管理者は空き時間から自動選出します。
      </p>
      {/* Optional fields */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="mb-1.5 block text-xs font-bold text-slate-700">
            場所／部屋名（任意）
          </label>
          <input
            type="text"
            maxLength={120}
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="例：防音室 B / 302実験室"
            className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-1.5 block text-xs font-bold text-slate-700">
              対象期間 開始（任意）
            </label>
            <input
              type="date"
              value={searchStartDate}
              onChange={(e) => setSearchStartDate(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-bold text-slate-700">
              対象期間 終了（任意）
            </label>
            <input
              type="date"
              value={searchEndDate}
              onChange={(e) => setSearchEndDate(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>
      </div>

      <div>
        <label className="mb-1.5 block text-xs font-bold text-slate-700">
          メモ（任意）
        </label>
        <textarea
          rows={3}
          maxLength={2000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="使用機材や持ち物などの連絡事項"
          className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
        />
      </div>

      <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
        <button
          type="button"
          onClick={() => router.back()}
          className="rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:text-sm"
        >
          キャンセル
        </button>
        <button
          type="submit"
          disabled={submitting}
          className="rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50 sm:text-sm"
        >
          {submitting
            ? "保存中..."
            : mode === "create"
              ? "Recordingを作成"
              : "変更を保存"}
        </button>
      </div>
    </form>
  );
}
