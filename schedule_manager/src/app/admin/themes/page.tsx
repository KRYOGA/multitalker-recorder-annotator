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
            各チームの録音テーマ（最大12件 / 全体84件）をFIFOキュー形式で管理できます。予約確定時に待機中の先頭テーマから自動で割り当てられます。
          </p>
        </div>

        <ThemeManagementClient />
      </div>
    </AppShell>
  );
}
