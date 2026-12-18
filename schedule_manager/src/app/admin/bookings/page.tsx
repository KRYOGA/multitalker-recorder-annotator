import { PlusCircle } from "lucide-react";
import Link from "next/link";
import { AdminSubNav } from "@/components/AdminSubNav";
import { AppShell } from "@/components/AppShell";
import { BookingManagementClient } from "@/components/BookingManagementClient";
import { requireAdmin } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";
import { getAllRecordingsSummary } from "@/lib/recording-service";

export const dynamic = "force-dynamic";

export default async function BookingManagementPage() {
  const user = await requireAdmin();
  const [recordings, teams] = await Promise.all([
    getAllRecordingsSummary(),
    prisma.team.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, color: true },
    }),
  ]);

  return (
    <AppShell user={user} activePath="/admin/bookings">
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
              Booking Management
            </h1>
            <p className="mt-1 text-xs text-slate-500 sm:text-sm">
              Recordingの日程確定・変更・予約キャンセル・中止を一括管理できます。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <AdminSubNav active="bookings" />
            <Link
              href="/recordings/new"
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs hover:bg-indigo-700 sm:text-sm"
            >
              <PlusCircle className="h-4 w-4" />
              新規作成
            </Link>
          </div>
        </div>

        <BookingManagementClient recordings={recordings} teams={teams} />
      </div>
    </AppShell>
  );
}
