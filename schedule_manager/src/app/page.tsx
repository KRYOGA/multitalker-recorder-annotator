import { RecordingStatus, UserRole } from "@prisma/client";
import { ownedReview } from "@/lib/speaker-review";
import { CalendarDays, PlusCircle, Headphones, ChevronRight } from "lucide-react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { DashboardClient } from "@/components/DashboardClient";
import { requireAuth } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";
import { getAllRecordingsSummary } from "@/lib/recording-service";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const user = await requireAuth();
  const [recordings, teams, pendingReviews] = await Promise.all([
    getAllRecordingsSummary(),
    prisma.team.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, color: true },
    }),
    user.role === UserRole.ADMIN
      ? 0
      : prisma.speakerReview.count({
          where: { ...ownedReview(user.id), submittedAt: null },
        }),
  ]);

  const draftCount = recordings.filter(
    (r) => r.status === RecordingStatus.DRAFT,
  ).length;
  const confirmedCount = recordings.filter(
    (r) => r.status === RecordingStatus.CONFIRMED,
  ).length;
  const mineCount = recordings.filter((r) =>
    r.participants.some((p) => p.id === user.id),
  ).length;

  const isAdmin = user.role === UserRole.ADMIN;

  return (
    <AppShell user={user} activePath="/">
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
              Dashboard
            </h1>
            <p className="mt-1 text-xs text-slate-500 sm:text-sm">
              Recordingの調整状況と自動抽出された候補件数を確認できます。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/availability"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-2xs transition hover:bg-slate-50 sm:text-sm"
            >
              <CalendarDays className="h-4 w-4 text-indigo-600" />
              参加可能日時を登録
            </Link>
            {isAdmin && (
              <Link
                href="/recordings/new"
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-indigo-700 sm:text-sm"
              >
                <PlusCircle className="h-4 w-4" />
                新規Recording作成
              </Link>
            )}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4">
            <p className="text-[11px] font-medium text-slate-500 sm:text-xs">
              調整中
            </p>
            <p className="mt-1 text-xl font-bold text-amber-600 sm:text-2xl">
              {draftCount}
              <span className="ml-1 text-xs font-normal text-slate-400">件</span>
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4">
            <p className="text-[11px] font-medium text-slate-500 sm:text-xs">
              確定済み
            </p>
            <p className="mt-1 text-xl font-bold text-emerald-600 sm:text-2xl">
              {confirmedCount}
              <span className="ml-1 text-xs font-normal text-slate-400">件</span>
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4">
            <p className="text-[11px] font-medium text-slate-500 sm:text-xs">
              自分が参加
            </p>
            <p className="mt-1 text-xl font-bold text-indigo-600 sm:text-2xl">
              {mineCount}
              <span className="ml-1 text-xs font-normal text-slate-400">件</span>
            </p>
          </div>
        </div>

        {!isAdmin && (
          <Link href="/reviews" className="flex items-center gap-3 rounded-2xl border border-indigo-100 bg-indigo-50 p-4 text-indigo-950 hover:bg-indigo-100">
            <Headphones className="shrink-0 text-indigo-600" />
            <div className="flex-1">
              <h2 className="font-bold">文字起こしレビュー</h2>
              <p className="mt-1 text-xs text-indigo-700">{pendingReviews ? `未提出の収録が${pendingReviews}件あります。自分の発話を確認しましょう。` : "現在、未提出のレビューはありません。"}</p>
            </div>
            <ChevronRight size={18} />
          </Link>
        )}

        <DashboardClient
          recordings={recordings}
          teams={teams}
          currentUserId={user.id}
          isAdmin={isAdmin}
        />
      </div>
    </AppShell>
  );
}
