import { notFound } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { requireAuth } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";
import { ownedReview } from "@/lib/speaker-review";
import { SpeakerReviewEditor } from "@/components/SpeakerReviewEditor";

export default async function Review({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireAuth();
  const { id } = await params;
  const review = await prisma.speakerReview.findFirst({
    where: { id, ...ownedReview(user.id) },
    select: {
      version: true,
      submittedAt: true,
      attempt: { select: { recording: { select: { title: true } } } },
      segments: {
        orderBy: [{ startMs: "asc" }, { id: "asc" }],
        select: {
          id: true,
          startMs: true,
          endMs: true,
          asrText: true,
          correctedText: true,
          reviewedAt: true,
        },
      },
    },
  });
  if (!review?.segments.length) notFound();
  return (
    <AppShell user={user} activePath="/reviews">
      <SpeakerReviewEditor
        key={id}
        id={id}
        title={review.attempt.recording.title}
        initial={review.segments}
        version={review.version}
        submitted={!!review.submittedAt}
      />
    </AppShell>
  );
}
