import { AppShell } from "@/components/AppShell";
import { RecordingForm } from "@/components/RecordingForm";
import { requireAdmin } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function NewRecordingPage() {
  const user = await requireAdmin();
  const [users, teams] = await Promise.all([
    prisma.user.findMany({
      orderBy: [{ name: "asc" }, { email: "asc" }],
      select: { id: true, name: true, email: true, role: true },
    }),
    prisma.team.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        color: true,
        members: { select: { userId: true } },
      },
    }),
  ]);

  return (
    <AppShell user={user} activePath="/recordings">
      <div className="mx-auto max-w-3xl space-y-5">
        <div>
          <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
            新規Recording作成
          </h1>
          <p className="mt-1 text-xs text-slate-500 sm:text-sm">
            チームを選択して4人を一括指定でき、必要回数分のセッションをまとめて作成することも可能です。
          </p>
        </div>

        <RecordingForm
          mode="create"
          currentUserId={user.id}
          users={users}
          teams={teams.map((t) => ({
            id: t.id,
            name: t.name,
            color: t.color,
            memberIds: t.members.map((m) => m.userId),
          }))}
        />
      </div>
    </AppShell>
  );
}
