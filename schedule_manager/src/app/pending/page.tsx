import { UserRole } from "@prisma/client";
import { Clock, LogOut } from "lucide-react";
import { redirect } from "next/navigation";
import { signOut } from "@/auth";
import { getSessionUser } from "@/lib/auth-helpers";

export const dynamic = "force-dynamic";

export default async function PendingPage() {
  const user = await getSessionUser();
  if (!user) {
    redirect("/login");
  }
  if (user.role !== UserRole.PENDING) {
    redirect("/");
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-50 via-indigo-50/40 to-slate-100 px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-sm sm:p-8">
        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
            <Clock className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              管理者の承認待ちです
            </h1>
            <p className="text-xs text-slate-500">Recording Schedule Manager</p>
          </div>
        </div>

        <p className="mb-4 text-sm leading-relaxed text-slate-600">
          このアカウントは現在、管理者による利用承認を待っています。承認が完了するまで、Recordingや参加者情報にはアクセスできません。
        </p>

        <div className="mb-6 rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-600">
          <div className="font-semibold text-slate-700">ログイン中のアカウント</div>
          <div className="mt-1 break-all font-mono text-slate-900">
            {user.email ?? "メールアドレス未取得"}
          </div>
        </div>

        <p className="mb-5 text-xs leading-relaxed text-slate-500">
          承認が完了しましたら、ページを再読み込みしてください。お急ぎの場合は管理者へ上記のメールアドレスをご連絡ください。
        </p>

        <form
          action={async () => {
            "use server";
            await signOut({ redirectTo: "/login" });
          }}
        >
          <button
            type="submit"
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 active:scale-[0.99]"
          >
            <LogOut className="h-4 w-4" />
            ログアウト
          </button>
        </form>
      </div>
    </div>
  );
}
