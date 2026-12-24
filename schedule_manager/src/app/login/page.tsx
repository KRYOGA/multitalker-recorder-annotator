import { UserRole } from "@prisma/client";
import { CalendarCheck2, Clock, Users } from "lucide-react";
import { redirect } from "next/navigation";
import { signIn } from "@/auth";
import { safeNextPath } from "@/lib/annotator";
import { getSessionUser } from "@/lib/auth-helpers";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const params = await searchParams;
  // Where to go after signing in, e.g. back to /annotator/launch.
  const next = safeNextPath(params.next);
  const user = await getSessionUser();
  if (user) {
    redirect(user.role === UserRole.PENDING ? "/pending" : next);
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-50 via-indigo-50/40 to-slate-100 px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-sm sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-600 text-sm font-bold text-white shadow-sm">
            RM
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              Recording Schedule Manager
            </h1>
            <p className="text-xs text-slate-500">
              研究プロジェクト日程調整システム
            </p>
          </div>
        </div>

        <p className="mb-5 text-sm leading-relaxed text-slate-600">
          参加可能日時を一度登録すると、参加予定のすべてのRecordingで共通の空き時間を自動抽出できます。
        </p>

        <ul className="mb-6 space-y-2.5 rounded-xl bg-slate-50 p-4 text-xs text-slate-600">
          <li className="flex items-center gap-2.5">
            <Clock className="h-4 w-4 shrink-0 text-indigo-600" />
            <span>10分刻み・日本時間（JST）でドラッグ登録</span>
          </li>
          <li className="flex items-center gap-2.5">
            <Users className="h-4 w-4 shrink-0 text-indigo-600" />
            <span>複数Recordingの参加者と前後バッファを自動計算</span>
          </li>
          <li className="flex items-center gap-2.5">
            <CalendarCheck2 className="h-4 w-4 shrink-0 text-indigo-600" />
            <span>PC・スマートフォンどちらからでも登録可能</span>
          </li>
        </ul>

        {params.error && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            ログインに失敗しました。Googleアカウントの設定を確認して再度お試しください。
          </div>
        )}

        <form
          action={async () => {
            "use server";
            await signIn("google", { redirectTo: next });
          }}
        >
          <button
            type="submit"
            className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-800 shadow-xs transition hover:bg-slate-50 active:scale-[0.99]"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
              />
            </svg>
            Googleアカウントでログイン
          </button>
        </form>

        <p className="mt-4 text-center text-[11px] text-slate-400">
          初回ログイン時は管理者の承認待ちとなり、承認後に利用できます
        </p>
      </div>
    </div>
  );
}
