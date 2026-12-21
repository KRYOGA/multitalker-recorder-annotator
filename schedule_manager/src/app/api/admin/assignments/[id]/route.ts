import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";

// DELETE cancels the assignment; the row stays so the annotator sees CANCELLED.
export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const authResult = await requireApiAdmin();
  if (authResult.errorResponse) return authResult.errorResponse;
  const { id } = await context.params;
  const result = await prisma.annotationAssignment.updateMany({
    where: { id, status: { not: "CANCELLED" } },
    data: { status: "CANCELLED" },
  });
  if (!result.count)
    return NextResponse.json(
      { error: "割り当てが見つからないか、すでに取り消されています。" },
      { status: 404 },
    );
  return NextResponse.json({ ok: true });
}
