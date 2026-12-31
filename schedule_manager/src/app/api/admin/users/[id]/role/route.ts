import { Prisma, UserRole } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { isEnvAdminEmail } from "@/auth";
import { requireApiAdmin } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";
import { updateUserRoleSchema } from "@/lib/validation";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const authResult = await requireApiAdmin();
  if (authResult.errorResponse) return authResult.errorResponse;

  const { id } = await context.params;
  const target = await prisma.user.findUnique({ where: { id } });
  if (!target) {
    return NextResponse.json(
      { error: "ユーザーが見つかりません。" },
      { status: 404 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "リクエスト形式が不正です。" },
      { status: 400 },
    );
  }

  const parsed = updateUserRoleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "ロールの指定が不正です。" },
      { status: 400 },
    );
  }

  const nextRole = parsed.data.role as UserRole;

  if (target.id === authResult.user.id && nextRole !== UserRole.ADMIN) {
    return NextResponse.json(
      { error: "自分自身の管理者権限を解除することはできません。" },
      { status: 400 },
    );
  }

  if (isEnvAdminEmail(target.email) && nextRole !== UserRole.ADMIN) {
    return NextResponse.json(
      {
        error:
          "環境変数（ADMIN_EMAILS）で指定された初期管理者は変更できません。",
      },
      { status: 400 },
    );
  }

  // Check and update in one serializable transaction: the booking route reads
  // admin roles inside its own serializable transaction, so a concurrent
  // confirmation that picks this user as supervisor conflicts with this one.
  try {
    return await prisma.$transaction(
      async (tx) => {
        if (
          nextRole !== UserRole.ADMIN &&
          (await tx.recording.count({
            where: {
              supervisorIds: { has: id },
              status: "CONFIRMED",
              confirmedEndAt: { gt: new Date() },
            },
          }))
        )
          return NextResponse.json(
            { error: "立ち会い予定を変更してから権限を解除してください。" },
            { status: 409 },
          );
        const updated = await tx.user.update({
          where: { id },
          data: { role: nextRole },
          select: { id: true, role: true },
        });
        return NextResponse.json({ user: updated });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034")
      return NextResponse.json(
        { error: "他の操作と競合しました。再読み込みしてください。" },
        { status: 409 },
      );
    throw e;
  }
}
