import { AppShell } from "@/components/AppShell";
import { ThemeManagementClient } from "@/components/ThemeManagementClient";
import { requireAdmin } from "@/lib/auth-helpers";

export const dynamic = "force-dynamic";

export default async function AdminThemesPage() {
  const user = await requireAdmin();

  return (
    <AppShell user={user} activePath="/admin/themes">
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
            テーマ管理
          </h1>
          <p className="mt-1 text-xs text-slate-500 sm:text-sm">
            各チーム最大12件、全体で84件です。録音期間内に話者4名と立ち会い管理者の空き時間が揃うと、12時間以上先の予約が自動で確定し、待機中のテーマが上から順に割り当てられます。
          </p>
        </div>

        <ThemeManagementClient />
      </div>
    </AppShell>
  );
}
