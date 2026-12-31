import {
  Bell,
  CalendarCheck,
  CalendarRange,
  ListOrdered,
  ShieldCheck,
  UsersRound,
} from "lucide-react";
import Link from "next/link";

const links = [
  { href: "/admin/plan", label: "録音計画", icon: CalendarCheck },
  { href: "/admin/teams", label: "チーム管理", icon: UsersRound },
  { href: "/admin/themes", label: "テーマ管理", icon: ListOrdered },
  { href: "/admin/bookings", label: "予約管理", icon: CalendarCheck },
  { href: "/admin/calendar", label: "全体カレンダー", icon: CalendarRange },
  { href: "/admin/notifications", label: "通知ログ", icon: Bell },
  { href: "/admin", label: "権限管理", icon: ShieldCheck },
] as const;

export type AdminPath = (typeof links)[number]["href"];

export function AdminLinks({ activePath }: { activePath: string }) {
  return links.map(({ href, label, icon: Icon }) => (
    <Link
      key={href}
      href={href}
      aria-current={activePath === href ? "page" : undefined}
      className="flex min-h-11 items-center gap-2 whitespace-nowrap rounded-lg px-3 text-sm font-medium text-slate-600 transition hover:bg-slate-100 aria-[current=page]:bg-indigo-50 aria-[current=page]:text-indigo-700 md:min-h-9 md:justify-center md:gap-1.5 md:px-1 md:text-xs lg:text-sm"
    >
      <Icon className="h-4 w-4" aria-hidden />
      {label}
    </Link>
  ));
}
