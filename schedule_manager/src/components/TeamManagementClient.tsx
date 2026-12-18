"use client";

import {
  CheckCircle2,
  Clock,
  Edit3,
  MailPlus,
  Plus,
  Search,
  Trash2,
  UsersRound,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  getTeamColorClasses,
  TEAM_COLOR_KEYS,
  TEAM_COLORS,
  TeamColorKey,
} from "@/lib/team-colors";
import { TeamSummaryItem } from "@/lib/team-service";

export interface TeamSelectableUser {
  id: string;
  name: string | null;
  email: string;
  hasLoggedIn: boolean;
}

interface InviteRow {
  email: string;
  name: string;
}

interface TeamModalState {
  mode: "create" | "edit";
  id?: string;
  name: string;
  color: TeamColorKey;
  description: string;
  memberIds: string[];
  inviteMembers: InviteRow[];
}

export function TeamManagementClient({
  initialTeams,
  users,
}: {
  initialTeams: TeamSummaryItem[];
  users: TeamSelectableUser[];
}) {
  const router = useRouter();
  const [modal, setModal] = useState<TeamModalState | null>(null);
  const [userSearch, setUserSearch] = useState("");
  const [newInviteEmail, setNewInviteEmail] = useState("");
  const [newInviteName, setNewInviteName] = useState("");
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter((u) =>
      `${u.name ?? ""} ${u.email}`.toLowerCase().includes(q),
    );
  }, [users, userSearch]);

  const openCreateModal = () => {
    const usedColors = new Set(initialTeams.map((t) => t.color));
    const defaultColor =
      TEAM_COLOR_KEYS.find((c) => !usedColors.has(c)) ?? "indigo";
    setModal({
      mode: "create",
      name: "",
      color: defaultColor,
      description: "",
      memberIds: [],
      inviteMembers: [],
    });
    setUserSearch("");
    setNewInviteEmail("");
    setNewInviteName("");
    setModalError(null);
  };

  const openEditModal = (team: TeamSummaryItem) => {
    setModal({
      mode: "edit",
      id: team.id,
      name: team.name,
      color: (TEAM_COLOR_KEYS.includes(team.color as TeamColorKey)
        ? team.color
        : "indigo") as TeamColorKey,
      description: team.description ?? "",
      memberIds: team.members.map((m) => m.id),
      inviteMembers: [],
    });
    setUserSearch("");
    setNewInviteEmail("");
    setNewInviteName("");
    setModalError(null);
  };

  const toggleMember = (userId: string) => {
    setModal((prev) => {
      if (!prev) return prev;
      const exists = prev.memberIds.includes(userId);
      return {
        ...prev,
        memberIds: exists
          ? prev.memberIds.filter((id) => id !== userId)
          : [...prev.memberIds, userId],
      };
    });
  };

  const addInviteRow = () => {
    const email = newInviteEmail.trim().toLowerCase();
    if (!email) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setModalError("有効なメールアドレスを入力してください。");
      return;
    }

    setModalError(null);
    // If already exists in registered users list, toggle them on directly
    const existingUser = users.find((u) => u.email.toLowerCase() === email);
    if (existingUser) {
      setModal((prev) =>
        prev && !prev.memberIds.includes(existingUser.id)
          ? { ...prev, memberIds: [...prev.memberIds, existingUser.id] }
          : prev,
      );
      setNewInviteEmail("");
      setNewInviteName("");
      return;
    }

    setModal((prev) => {
      if (!prev) return prev;
      if (prev.inviteMembers.some((i) => i.email === email)) return prev;
      return {
        ...prev,
        inviteMembers: [
          ...prev.inviteMembers,
          { email, name: newInviteName.trim() },
        ],
      };
    });
    setNewInviteEmail("");
    setNewInviteName("");
  };

  const removeInviteRow = (email: string) => {
    setModal((prev) =>
      prev
        ? {
            ...prev,
            inviteMembers: prev.inviteMembers.filter((i) => i.email !== email),
          }
        : prev,
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modal) return;
    setSaving(true);
    setModalError(null);
    try {
      const url =
        modal.mode === "create"
          ? "/api/admin/teams"
          : `/api/admin/teams/${modal.id}`;
      const method = modal.mode === "create" ? "POST" : "PATCH";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: modal.name,
          color: modal.color,
          description: modal.description.trim() || null,
          memberIds: modal.memberIds,
          inviteMembers: modal.inviteMembers.map((i) => ({
            email: i.email,
            name: i.name || null,
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? "チームの保存に失敗しました。");
      }
      setModal(null);
      router.refresh();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : "保存に失敗しました。");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (team: TeamSummaryItem) => {
    const ok = window.confirm(
      `「${team.name}」を削除しますか？（紐づくRecording自体は削除されず、チーム解除のみ行われます）`,
    );
    if (!ok) return;

    setDeletingId(team.id);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/admin/teams/${team.id}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? "削除に失敗しました。");
      }
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "削除に失敗しました。");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          4人1組の固定メンバーを登録しておくと、Recording作成時にワンクリックで参加者を設定できます。未ログインメンバーもGmailで事前登録可能です。
        </p>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs hover:bg-indigo-700 sm:text-sm"
        >
          <Plus className="h-4 w-4" />
          新規チーム作成
        </button>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {errorMsg}
        </div>
      )}

      {initialTeams.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <UsersRound className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-2 text-sm font-semibold text-slate-700">
            チームがまだ作成されていません
          </p>
          <p className="mt-1 text-xs text-slate-500">
            「新規チーム作成」からTeam A・Team B・Team Cなどのグループを作成してください。
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {initialTeams.map((team) => {
            const style = getTeamColorClasses(team.color);
            return (
              <div
                key={team.id}
                className={`flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs ${style.border}`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-bold ${style.badge}`}
                      >
                        <span className={`h-2 w-2 rounded-full ${style.dot}`} />
                        {team.name}
                      </span>
                      <div className="mt-1.5 text-[11px] text-slate-500">
                        メンバー {team.members.length}名 ／ Recording{" "}
                        {team.recordingCount}件
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditModal(team)}
                        title="編集"
                        className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={deletingId === team.id}
                        onClick={() => handleDelete(team)}
                        title="削除"
                        className="rounded-lg border border-red-200 p-1.5 text-red-600 hover:bg-red-50 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {team.description && (
                    <p className="mt-2.5 text-xs text-slate-600">
                      {team.description}
                    </p>
                  )}

                  <div className="mt-4 space-y-2">
                    {team.members.length === 0 ? (
                      <p className="text-xs text-slate-400">
                        メンバー未設定
                      </p>
                    ) : (
                      team.members.map((m) => (
                        <div
                          key={m.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-2.5 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-semibold text-slate-800">
                              {m.name ?? "名前未設定"}
                            </div>
                            <div className="truncate text-[11px] text-slate-500">
                              {m.email}
                            </div>
                          </div>

                          <div className="flex shrink-0 flex-col items-end gap-1">
                            {m.hasLoggedIn ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                                <CheckCircle2 className="h-2.5 w-2.5" />
                                ログイン済
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                                <Clock className="h-2.5 w-2.5" />
                                未ログイン
                              </span>
                            )}
                            <span className="text-[10px] text-slate-500">
                              空き枠 {m.futureAvailabilityCount}件
                            </span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Modal */}
      {modal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4">
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl sm:p-6">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {modal.mode === "create" ? "新規チーム作成" : "チームを編集"}
              </h3>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {modalError && (
              <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                {modalError}
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">
                    チーム名 <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={60}
                    value={modal.name}
                    onChange={(e) =>
                      setModal((m) => (m ? { ...m, name: e.target.value } : m))
                    }
                    placeholder="例：Team A"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">
                    識別カラー
                  </label>
                  <div className="flex flex-wrap items-center gap-2 pt-1.5">
                    {TEAM_COLOR_KEYS.map((key) => {
                      const c = TEAM_COLORS[key];
                      const active = modal.color === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() =>
                            setModal((m) => (m ? { ...m, color: key } : m))
                          }
                          title={c.label}
                          className={`h-7 w-7 rounded-full ${c.swatch} transition ${
                            active
                              ? "ring-2 ring-slate-900 ring-offset-2"
                              : "opacity-70 hover:opacity-100"
                          }`}
                        />
                      );
                    })}
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">
                  メモ（任意）
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={modal.description}
                  onChange={(e) =>
                    setModal((m) =>
                      m ? { ...m, description: e.target.value } : m,
                    )
                  }
                  placeholder="例：月曜午後担当グループ"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>

              {/* Pre-register by Gmail */}
              <div className="rounded-xl border border-indigo-100 bg-indigo-50/40 p-3.5">
                <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-indigo-950">
                  <MailPlus className="h-4 w-4 text-indigo-600" />
                  未ログインメンバーをGmailで事前追加
                </div>
                <p className="mb-2.5 text-[11px] text-slate-600">
                  まだアプリにログインしていないメンバーのGmailを入力して追加できます（初回Googleログイン時に自動で紐づきます）。
                </p>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="email"
                    value={newInviteEmail}
                    onChange={(e) => setNewInviteEmail(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addInviteRow();
                      }
                    }}
                    placeholder="member@gmail.com"
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={newInviteName}
                    onChange={(e) => setNewInviteName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addInviteRow();
                      }
                    }}
                    placeholder="表示名（任意）"
                    className="sm:w-36 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={addInviteRow}
                    className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    追加
                  </button>
                </div>

                {modal.inviteMembers.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {modal.inviteMembers.map((inv) => (
                      <span
                        key={inv.email}
                        className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-medium text-indigo-900"
                      >
                        {inv.name ? `${inv.name} (${inv.email})` : inv.email}
                        <button
                          type="button"
                          onClick={() => removeInviteRow(inv.email)}
                          className="text-slate-400 hover:text-red-600"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Existing users */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-700">
                    登録済みユーザーから選択（{modal.memberIds.length + modal.inviteMembers.length}名）
                  </label>
                </div>

                <div className="relative mb-2">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="名前・メールアドレスで検索"
                    className="w-full rounded-xl border border-slate-200 py-1.5 pl-8 pr-3 text-xs focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div className="max-h-44 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
                  {filteredUsers.map((u) => {
                    const checked = modal.memberIds.includes(u.id);
                    return (
                      <label
                        key={u.id}
                        className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs ${
                          checked ? "bg-indigo-50/60" : "hover:bg-slate-50"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleMember(u.id)}
                            className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                          />
                          <div className="min-w-0">
                            <div className="truncate font-semibold text-slate-800">
                              {u.name ?? "名前未設定"}
                            </div>
                            <div className="truncate text-[11px] text-slate-500">
                              {u.email}
                            </div>
                          </div>
                        </div>
                        {!u.hasLoggedIn && (
                          <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                            未ログイン
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => setModal(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  閉じる
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {saving ? "保存中..." : "チームを保存"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
