import { prisma } from "./prisma";
import { reviewChangeSchema } from "./validation";

export function ownedReview(userId: string) {
  return { userId, attempt: { success: true, speakerIds: { has: userId } } };
}

export async function changeReview(userId: string, id: string, input: unknown) {
  const parsed = reviewChangeSchema.safeParse(input);
  if (!parsed.success) return false;
  const data = parsed.data;
  return prisma.$transaction(async (tx) => {
    const submit = data.action === "submit";
    // Claim this revision first so an edit and a submission cannot both win.
    const result = await tx.speakerReview.updateMany({
      where: {
        ...ownedReview(userId),
        id,
        version: data.version,
        submittedAt: null,
        segments: submit
          ? { some: {}, none: { reviewedAt: null } }
          : { some: { id: data.segmentId } },
      },
      data: {
        version: { increment: 1 },
        ...(submit ? { submittedAt: new Date() } : {}),
      },
    });
    if (!result.count) return false;
    if (!submit)
      await tx.reviewSegment.update({
        where: { id: data.segmentId, reviewId: id },
        data: { correctedText: data.text, reviewedAt: new Date() },
        select: { id: true },
      });
    return true;
  });
}
