import { UserRole } from "@prisma/client";
import {
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  Headphones,
  LayoutDashboard,
  LogOut,
  PlusCircle,
  ShieldCheck,
  UsersRound,
} from "lucide-react";
import Link from "next/link";
import { signOut } from "@/auth";
import { SessionUser } from "@/lib/auth-helpers";

export type AppActivePath =
  | "/"
  | "/reviews"
  | "/availability"
  | "/recordings"
  | "/admin"
  | "/admin/teams"
  | "/admin/bookings"
  | "/admin/calendar"
  | "/admin/notifications";

interface AppShellProps {
  user: SessionUser;
  activePath: AppActivePath;
  children: React.ReactNode;
}

export function AppShell({ user, activePath, children }: AppShellProps) {
  const isAdmin = user.role === UserRole.ADMIN;

  const navItems = [
    { href: "/", label: "Dashboard", key: "/" as const, icon: LayoutDashboard },
    {
      href: "/availability",
      label: "My Availability",
      key: "/availability" as const,
      icon: CalendarDays,
    },
    ...(!isAdmin
      ? [{ href: "/reviews", label: "文字起こしレビュー", key: "/reviews" as const, icon: Headphones }]
      : []),
  ];

  const isAdminSection =
    activePath === "/admin" ||
    activePath === "/admin/teams" ||
    activePath === "/admin/bookings" ||
    activePath === "/admin/calendar" ||
    activePath === "/admin/notifications";

  return (
    <div className="min-h-screen pb-20 sm:pb-8">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4">
          <div className="flex items-center gap-5">
            <Link
              href="/"
              className="flex items-center gap-2 text-sm font-bold tracking-tight text-slate-900 sm:text-base"
            >
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-xs font-bold text-white">
                RM
              </span>
              <span className="hidden sm:inline">Recording Manager</span>
            </Link>

            <nav className="hidden items-center gap-1 md:flex">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activePath === item.key;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium transition ${
                      active
                        ? "bg-indigo-50 text-indigo-700"
                        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </Link>
                );
              })}

              {isAdmin && (
                <>
                  <Link
                    href="/recordings/new"
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium transition ${
                      activePath === "/recordings"
                        ? "bg-indigo-50 text-indigo-700"
                        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    <PlusCircle className="h-4 w-4" />
                    新規作成
                  </Link>
                  <Link
                    href="/admin/teams"
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium transition ${
                      activePath === "/admin/teams"
                        ? "bg-indigo-50 text-indigo-700"
                        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    <UsersRound className="h-4 w-4" />
                    チーム
                  </Link>
                  <Link
                    href="/admin/bookings"
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium transition ${
                      activePath === "/admin/bookings"
                        ? "bg-indigo-50 text-indigo-700"
                        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    <CalendarCheck className="h-4 w-4" />
                    予約管理
                  </Link>
                  <Link
                    href="/admin/calendar"
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium transition ${
                      activePath === "/admin/calendar"
                        ? "bg-indigo-50 text-indigo-700"
                        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    <CalendarRange className="h-4 w-4" />
                    全体カレンダー
                  </Link>
                  <Link
                    href="/admin"
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium transition ${
                      activePath === "/admin"
                        ? "bg-indigo-50 text-indigo-700"
                        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    <ShieldCheck className="h-4 w-4" />
                    権限管理
                  </Link>
                </>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 py-1 pl-1.5 pr-2.5">
              {user.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={user.image}
                  alt={user.name ?? "User"}
                  className="h-6 w-6 rounded-full object-cover"
                />
              ) : (
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-indigo-100 text-xs font-semibold text-indigo-700">
                  {(user.name ?? user.email ?? "U").slice(0, 1).toUpperCase()}
                </span>
              )}
              <span className="max-w-[110px] truncate text-xs font-medium text-slate-700 sm:max-w-[160px]">
                {user.name ?? user.email}
              </span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                  isAdmin
                    ? "bg-indigo-100 text-indigo-700"
                    : "bg-slate-200 text-slate-700"
                }`}
              >
                {isAdmin
                  ? "管理者"
                  : user.role === UserRole.ANNOTATOR
                    ? "アノテーター"
                    : "参加者"}
              </span>
            </div>

            <form
              action={async () => {
                "use server";
                await signOut({ redirectTo: "/login" });
              }}
            >
              <button
                type="submit"
                title="ログアウト"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">ログアウト</span>
              </button>
            </form>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-5 sm:py-7">{children}</main>

      {/* Mobile bottom navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur md:hidden">
        <div className={`grid ${isAdmin ? "grid-cols-4" : "grid-cols-3"}`}>
          <Link
            href="/"
            className={`flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-medium ${
              activePath === "/" ? "text-indigo-600" : "text-slate-500"
            }`}
          >
            <LayoutDashboard className="h-5 w-5" />
            <span>Dashboard</span>
          </Link>
          <Link
            href="/availability"
            className={`flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-medium ${
              activePath === "/availability" ? "text-indigo-600" : "text-slate-500"
            }`}
          >
            <CalendarDays className="h-5 w-5" />
            <span>空き時間</span>
          </Link>
          {!isAdmin && (
            <Link href="/reviews" className={`flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-medium ${activePath === "/reviews" ? "text-indigo-600" : "text-slate-500"}`}>
              <Headphones className="h-5 w-5" />
              文字起こし
            </Link>
          )}
          {isAdmin && (
            <>
              <Link
                href="/admin/bookings"
                className={`flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-medium ${
                  activePath === "/admin/bookings"
                    ? "text-indigo-600"
                    : "text-slate-500"
                }`}
              >
                <CalendarCheck className="h-5 w-5" />
                <span>予約管理</span>
              </Link>
              <Link
                href="/admin/calendar"
                className={`flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-medium ${
                  activePath === "/admin/calendar" || (isAdminSection && activePath === "/admin")
                    ? "text-indigo-600"
                    : "text-slate-500"
                }`}
              >
                <CalendarRange className="h-5 w-5" />
                <span>全体/管理</span>
              </Link>
            </>
          )}
        </div>
      </nav>
    </div>
  );
}
