"use client";

import { UserRole } from "@prisma/client";
import { Clock, PenLine, Shield, User, UserPlus } from "lucide-react";
import { FormEvent, useState } from "react";

export interface AdminUserRow {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
  role: UserRole;
  availabilityCount: number;
  recordingCount: number;
  isEnvAdmin: boolean;
}

const ROLE_OPTIONS: { value: UserRole; label: string }[] = [
  { value: UserRole.PENDING, label: "承認待ち" },
  { value: UserRole.PARTICIPANT, label: "参加者" },
  { value: UserRole.ANNOTATOR, label: "アノテーター" },
  { value: UserRole.ADMIN, label: "管理者" },
];

export function AdminUsersTable({
  initialUsers,
  currentUserId,
}: {
  initialUsers: AdminUserRow[];
  currentUserId: string;
}) {
  const [users, setUsers] = useState(initialUsers);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [newEmail, setNewEmail] = useState("");
  const [newName, setNewName] = useState("");
  const [newRole, setNewRole] = useState<UserRole>(UserRole.PARTICIPANT);
  const [creating, setCreating] = useState(false);

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: newEmail,
          name: newName || null,
          role: newRole,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? "ユーザーの事前登録に失敗しました。");
      }
      if (data.user) {
        setUsers((prev) => [data.user as AdminUserRow, ...prev]);
      }
      setNewEmail("");
      setNewName("");
      setNewRole(UserRole.PARTICIPANT);
      setSuccessMsg("ユーザーを事前登録しました。");
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "事前登録に失敗しました。",
      );
    } finally {
      setCreating(false);
    }
  };

  const handleChangeRole = async (target: AdminUserRow, nextRole: UserRole) => {
    if (nextRole === target.role) return;
    setBusyId(target.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch(`/api/admin/users/${target.id}/role`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: nextRole }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? "権限の変更に失敗しました。");
      }
      setUsers((prev) =>
        prev.map((u) => (u.id === target.id ? { ...u, role: nextRole } : u)),
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "変更に失敗しました。");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <form
        onSubmit={handleCreateUser}
        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs"
      >
        <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-slate-700 sm:text-sm">
          <UserPlus className="h-4 w-4 text-indigo-600" />
          ユーザー事前登録（チーム編成とは独立して追加できます）
        </div>
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
          <div className="flex-1">
            <label
              htmlFor="preregister-email"
              className="mb-1 block text-[11px] font-medium text-slate-600"
            >
              メールアドレス（Google）
            </label>
            <input
              id="preregister-email"
              type="email"
              required
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="member@example.com"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none sm:text-sm"
            />
          </div>
          <div className="sm:w-48">
            <label
              htmlFor="preregister-name"
              className="mb-1 block text-[11px] font-medium text-slate-600"
            >
              表示名（任意）
            </label>
            <input
              id="preregister-name"
              type="text"
              maxLength={80}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="山田 太郎"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none sm:text-sm"
            />
          </div>
          <div className="sm:w-36">
            <label
              htmlFor="preregister-role"
              className="mb-1 block text-[11px] font-medium text-slate-600"
            >
              初期ロール
            </label>
            <select
              id="preregister-role"
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as UserRole)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none sm:text-sm"
            >
              {ROLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            disabled={creating}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
          >
            <UserPlus className="h-3.5 w-3.5" />
            {creating ? "登録中..." : "事前登録"}
          </button>
        </div>
      </form>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {errorMsg}
        </div>
      )}
      {successMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-700">
          {successMsg}
        </div>
      )}

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <table className="w-full min-w-[600px] text-left text-xs sm:text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
            <tr>
              <th className="px-4 py-3">ユーザー</th>
              <th className="px-4 py-3">ロール</th>
              <th className="px-4 py-3">登録空き枠</th>
              <th className="px-4 py-3">参加Recording</th>
              <th className="px-4 py-3 text-right">権限変更</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {users.map((u) => {
              const isSelf = u.id === currentUserId;
              const locked =
                u.role === UserRole.ADMIN && (isSelf || u.isEnvAdmin);

              return (
                <tr key={u.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      {u.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={u.image}
                          alt={u.name ?? u.email}
                          className="h-8 w-8 rounded-full object-cover"
                        />
                      ) : (
                        <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-indigo-100 text-xs font-semibold text-indigo-700">
                          {(u.name ?? u.email).slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <div>
                        <div className="font-semibold text-slate-900">
                          {u.name ?? "名前未設定"}
                          {isSelf && (
                            <span className="ml-1.5 text-[11px] font-normal text-slate-400">
                              (あなた)
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {u.email}
                        </div>
                      </div>
                    </div>
                  </td>

                  <td className="px-4 py-3">
                    {u.role === UserRole.ADMIN ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                        <Shield className="h-3 w-3" />
                        管理者
                        {u.isEnvAdmin && " (初期)"}
                      </span>
                    ) : u.role === UserRole.PENDING ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                        <Clock className="h-3 w-3" />
                        承認待ち
                      </span>
                    ) : u.role === UserRole.ANNOTATOR ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                        <PenLine className="h-3 w-3" />
                        アノテーター
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                        <User className="h-3 w-3" />
                        参加者
                      </span>
                    )}
                  </td>

                  <td className="px-4 py-3 text-slate-600">
                    {u.availabilityCount}件
                  </td>

                  <td className="px-4 py-3 text-slate-600">
                    {u.recordingCount}件
                  </td>

                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center justify-end gap-2">
                      {u.role === UserRole.PENDING && (
                        <button
                          type="button"
                          disabled={busyId === u.id}
                          onClick={() =>
                            handleChangeRole(u, UserRole.PARTICIPANT)
                          }
                          className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          {busyId === u.id ? "更新中..." : "参加者に承認"}
                        </button>
                      )}
                      <select
                        aria-label={`${u.email} のロール`}
                        value={u.role}
                        disabled={locked || busyId === u.id}
                        onChange={(e) =>
                          handleChangeRole(u, e.target.value as UserRole)
                        }
                        title={
                          locked
                            ? "自分自身および環境変数指定の初期管理者は変更できません"
                            : undefined
                        }
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {ROLE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
