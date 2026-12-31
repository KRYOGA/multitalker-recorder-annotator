import { autoBook } from "@/lib/auto-book";
import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";
import {
  checkFixedTeam,
  TeamConstraintError,
  resolveTeamMemberIds,
} from "@/lib/team-service";
import { teamPayloadSchema } from "@/lib/validation";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const authResult = await requireApiAdmin();
  if (authResult.errorResponse) return authResult.errorResponse;

  const { id } = await context.params;
  const existing = await prisma.team.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json(
      { error: "チームが見つかりません。" },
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

  const parsed = teamPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "入力値が不正です。" },
      { status: 400 },
    );
  }

  const data = parsed.data;

  try {
    await prisma.$transaction(async (tx) => {
      const duplicate = await tx.team.findFirst({
        where: { name: data.name, id: { not: id } },
        select: { id: true },
      });
      if (duplicate) {
        throw new Error("DUPLICATE_TEAM_NAME");
      }

      const finalMemberIds = await resolveTeamMemberIds(
        tx,
        data.memberIds,
        data.inviteMembers,
      );
      await checkFixedTeam(tx, finalMemberIds, id);

      await tx.team.update({
        where: { id },
        data: {
          name: data.name,
          color: data.color,
          description: data.description || null,
        },
      });

      await tx.teamMember.deleteMany({ where: { teamId: id } });
      if (finalMemberIds.length > 0) {
        await tx.teamMember.createMany({
          data: finalMemberIds.map((userId) => ({
            teamId: id,
            userId,
          })),
        });
      }
    });

    await autoBook();
    return NextResponse.json({ id });
  } catch (err) {
    if (err instanceof TeamConstraintError)
      return NextResponse.json({ error: err.message }, { status: 409 });
    if (err instanceof Error && err.message === "DUPLICATE_TEAM_NAME") {
      return NextResponse.json(
        { error: "同じチーム名がすでに存在します。" },
        { status: 409 },
      );
    }
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      return NextResponse.json(
        { error: "同じチーム名またはメールアドレスの重複が発生しました。" },
        { status: 409 },
      );
    }
    if (err instanceof Error && err.message.includes("存在しないメンバー")) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    throw err;
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const authResult = await requireApiAdmin();
  if (authResult.errorResponse) return authResult.errorResponse;

  const { id } = await context.params;
  const existing = await prisma.team.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json(
      { error: "チームが見つかりません。" },
      { status: 404 },
    );
  }

  const deleted = await prisma.team.deleteMany({
    where: { id, recordings: { none: {} }, pendingThemes: {none:{}} },
  });
  if (!deleted.count)
    return NextResponse.json(
      { error: "テーマまたは録音が登録されたチームは削除できません。" },
      { status: 409 },
    );
  return NextResponse.json({ ok: true });
}
