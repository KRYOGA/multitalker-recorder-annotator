import { isEnvAdminEmail } from "@/auth";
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
              登録済みユーザーのロール管理（管理者への昇格）を行えます。
            </p>
          </div>

        </div>

        <AdminUsersTable initialUsers={rows} currentUserId={user.id} />
      </div>
    </AppShell>
  );
}
