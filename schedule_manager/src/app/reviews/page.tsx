import Link from "next/link";
import { ChevronRight, Headphones } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { requireAuth } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";
import { ownedReview } from "@/lib/speaker-review";
import { utcToJstDateStr, utcToJstTimeStr } from "@/lib/jst";

export default async function Reviews() {
  const user = await requireAuth();
  const reviews = await prisma.speakerReview.findMany({
    where: ownedReview(user.id),
    orderBy: [
      { submittedAt: { sort: "desc", nulls: "first" } },
      { attempt: { startAt: "desc" } },
    ],
    select: {
      id: true,
      submittedAt: true,
      attempt: {
        select: { startAt: true, recording: { select: { title: true } } },
      },
      segments: { select: { reviewedAt: true } },
    },
  });
  return (
    <AppShell user={user} activePath="/reviews">
      <div className="mx-auto max-w-3xl space-y-4">
        <h1 className="text-2xl font-bold">文字起こしレビュー</h1>
        <p className="text-sm text-slate-600">
          自分の発話を聞き、自動文字起こしの誤りを修正してください。
        </p>
        {!reviews.length && (
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
            <Headphones className="mx-auto mb-3 text-indigo-500" />
            収録後、文字起こしの準備ができるとここに表示されます。
          </div>
        )}
        {reviews.map(({ id, attempt, segments, submittedAt }) => {
          const done = segments.filter((s) => s.reviewedAt).length;
          return (
            <Link
              key={id}
              href={"/reviews/" + id}
              className="block rounded-2xl border border-slate-200 bg-white p-5 shadow-sm hover:border-indigo-400"
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs text-slate-500">
                    {utcToJstDateStr(attempt.startAt)}{" "}
                    {utcToJstTimeStr(attempt.startAt)}
                  </p>
                  <h2 className="mt-1 font-bold">{attempt.recording.title}</h2>
                </div>
                <span className="flex shrink-0 items-center text-sm font-semibold text-indigo-700">
                  {submittedAt
                    ? "提出済み"
                    : done === segments.length
                      ? "提出する"
                      : done
                        ? "再開"
                        : "開始"}
                  <ChevronRight size={17} />
                </span>
              </div>
              <div className="mt-4 flex items-center gap-4">
                <progress
                  className="h-2 min-w-0 flex-1 accent-indigo-600"
                  value={done}
                  max={segments.length}
                />
                <span className="text-xs text-slate-600">
                  {done} / {segments.length} 発話を確認
                </span>
              </div>
            </Link>
          );
        })}
      </div>
    </AppShell>
  );
}
