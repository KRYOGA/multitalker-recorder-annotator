import { AdminSubNav } from "@/components/AdminSubNav";
import { AppShell } from "@/components/AppShell";
import { TeamManagementClient } from "@/components/TeamManagementClient";
import { requireAdmin } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";
import { getAllTeamsSummary } from "@/lib/team-service";

export const dynamic = "force-dynamic";

export default async function AdminTeamsPage() {
  const user = await requireAdmin();

  const [teams, users] = await Promise.all([
    getAllTeamsSummary(),
    prisma.user.findMany({
      orderBy: [{ name: "asc" }, { email: "asc" }],
      select: {
        id: true,
        name: true,
        email: true,
        _count: { select: { accounts: true } },
      },
    }),
  ]);

  return (
    <AppShell user={user} activePath="/admin/teams">
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
              Team Management
            </h1>
            <p className="mt-1 text-xs text-slate-500 sm:text-sm">
              チームごとの参加メンバーを管理し、未ログインメンバーの事前登録も行えます。
            </p>
          </div>
          <AdminSubNav active="teams" />
        </div>

        <TeamManagementClient
          initialTeams={teams}
          users={users.map((u) => ({
            id: u.id,
            name: u.name,
            email: u.email,
            hasLoggedIn: u._count.accounts > 0,
          }))}
        />
      </div>
    </AppShell>
  );
}
