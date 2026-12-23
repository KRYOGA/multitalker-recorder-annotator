import { PlusCircle } from "lucide-react";
import Link from "next/link";
import { isEnvAdminEmail } from "@/auth";
import { AdminSubNav } from "@/components/AdminSubNav";
import { AdminUsersTable } from "@/components/AdminUsersTable";
import { AppShell } from "@/components/AppShell";
import { requireAdmin } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const user = await requireAdmin();

  const users = await prisma.user.findMany({
    orderBy: [{ role: "desc" }, { createdAt: "asc" }],
    select: {
      id: true,
      name: true,
      email: true,
      image: true,
      role: true,
      _count: {
        select: {
          availabilities: true,
          recordingParticipants: true,
        },
      },
    },
  });

  const rows = users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    image: u.image,
    role: u.role,
    availabilityCount: u._count.availabilities,
    recordingCount: u._count.recordingParticipants,
    isEnvAdmin: isEnvAdminEmail(u.email),
  }));

  return (
    <AppShell user={user} activePath="/admin">
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
              管理メニュー・権限管理
            </h1>
            <p className="mt-1 text-xs text-slate-500 sm:text-sm">
              ユーザーの事前登録、承認待ちユーザーの承認、ロール管理やRecordingの作成を行えます。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <AdminSubNav active="users" />
            <Link
              href="/recordings/new"
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs hover:bg-indigo-700 sm:text-sm"
            >
              <PlusCircle className="h-4 w-4" />
              新規Recording作成
            </Link>
          </div>
        </div>

        <AdminUsersTable initialUsers={rows} currentUserId={user.id} />
      </div>
    </AppShell>
  );
}
