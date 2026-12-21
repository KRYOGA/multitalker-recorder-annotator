import { NextResponse } from "next/server";
import { requireAnnotatorApi } from "@/lib/annotator-api";
import { prisma } from "@/lib/prisma";
import { annotationProgressSchema } from "@/lib/validation";

// POST /api/annotator/assignments/{id}/progress: counts only, never transcript text.
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = requireAnnotatorApi(request);
  if (denied) return denied;
  const { id } = await context.params;
  const parsed = annotationProgressSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid progress" }, { status: 400 });

  return prisma.$transaction(async (tx) => {
    const row = await tx.annotationAssignment.findUnique({ where: { id } });
    if (!row)
      return NextResponse.json({ error: "No such assignment" }, { status: 404 });
    if (row.status === "CANCELLED")
      return NextResponse.json({ error: "Assignment cancelled" }, { status: 409 });
    // A report older than the stored one (a late retry) is accepted but ignored.
    if (parsed.data.rev >= row.rev)
      await tx.annotationAssignment.update({
        where: { id },
        data: { ...parsed.data, progressAt: new Date() },
      });
    return NextResponse.json({ ok: true });
  });
}
