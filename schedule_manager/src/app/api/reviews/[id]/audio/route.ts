import { requireApiAuth } from "@/lib/auth-helpers";
import { ownedReview } from "@/lib/speaker-review";
import { prisma } from "@/lib/prisma";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;
  const { id } = await params;
  const clip = await prisma.reviewSegment.findFirst({
    where: { id, review: ownedReview(auth.user.id) },
    select: { audio: true },
  });
  if (!clip) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(clip.audio), {
    headers: {
      "Content-Type": "audio/mpeg",
      "Cache-Control": "private, no-store",
    },
  });
}
