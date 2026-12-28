"use client";

import { UserRole } from "@prisma/client";
import { PenLine, Shield, User } from "lucide-react";
import { useState } from "react";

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

  const handleChangeRole = async (target: AdminUserRow, nextRole: UserRole) => {
    if (nextRole === target.role) return;
    setBusyId(target.id);
    setErrorMsg(null);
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
    <div className="space-y-3">
      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {errorMsg}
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
                    <select
                      aria-label="ロール"
                      value={u.role}
                      disabled={locked || busyId === u.id}
                      onChange={(e) =>
                        handleChangeRole(u, e.target.value as UserRole)
                      }
                      title={
                        locked
                          ? "自分自身および環境変数指定の初期管理者は解除できません"
                          : undefined
                      }
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <option value={UserRole.PARTICIPANT}>参加者</option>
                      <option value={UserRole.ANNOTATOR}>アノテーター</option>
                      <option value={UserRole.ADMIN}>管理者</option>
                    </select>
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
