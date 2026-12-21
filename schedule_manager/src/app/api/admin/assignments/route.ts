import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { AssignmentRuleError, createAssignment } from "@/lib/annotator-api";
import { requireApiAdmin } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";
import { annotationAssignmentSchema } from "@/lib/validation";

export async function POST(request: NextRequest) {
  const authResult = await requireApiAdmin();
  if (authResult.errorResponse) return authResult.errorResponse;
  const parsed = annotationAssignmentSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success)
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "入力値が不正です。" },
      { status: 400 },
    );
  try {
    const assignment = await prisma.$transaction(
      (tx) => createAssignment(tx, parsed.data, authResult.user.id),
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    return NextResponse.json({ assignment }, { status: 201 });
  } catch (err) {
    if (err instanceof AssignmentRuleError)
      return NextResponse.json({ error: err.message }, { status: 409 });
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2034")
      return NextResponse.json(
        { error: "他の操作と競合しました。もう一度お試しください。" },
        { status: 409 },
      );
    throw err;
  }
}
