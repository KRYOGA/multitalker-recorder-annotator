import {
  Bell,
  CalendarCheck,
  CalendarRange,
  PenLine,
  ShieldCheck,
  UsersRound,
} from "lucide-react";
import Link from "next/link";

export function AdminSubNav({
  active,
}: {
  active:
    | "plan"
    | "teams"
    | "bookings"
    | "calendar"
    | "notifications"
    | "assignments"
    | "users";
}) {
  const links = [
    {
      key: "plan" as const,
      href: "/admin/plan",
      label: "録音計画",
      icon: CalendarCheck,
    },
    {
      key: "teams" as const,
      href: "/admin/teams",
      label: "チーム管理",
      icon: UsersRound,
    },
    {
      key: "bookings" as const,
      href: "/admin/bookings",
      label: "予約管理",
      icon: CalendarCheck,
    },
    {
      key: "calendar" as const,
      href: "/admin/calendar",
      label: "全体カレンダー",
      icon: CalendarRange,
    },
    {
      key: "notifications" as const,
      href: "/admin/notifications",
      label: "通知ログ",
      icon: Bell,
    },
    {
      key: "assignments" as const,
      href: "/admin/assignments",
      label: "アノテーション",
      icon: PenLine,
    },
    {
      key: "users" as const,
      href: "/admin",
      label: "権限管理",
      icon: ShieldCheck,
    },
  ];

  return (
    <div className="inline-flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
      {links.map((item) => {
        const Icon = item.icon;
        const isActive = active === item.key;
        return (
          <Link
            key={item.key}
            href={item.href}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${
              isActive
                ? "bg-indigo-600 text-white shadow-xs"
                : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            }`}
          >
            <Icon className="h-4 w-4" />
            {item.label}
          </Link>
        );
      })}
    </div>
  );
}
