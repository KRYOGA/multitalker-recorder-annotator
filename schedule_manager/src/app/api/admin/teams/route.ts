import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";
import {
  getAllTeamsSummary,
  checkFixedTeam,
  TeamConstraintError,
  resolveTeamMemberIds,
} from "@/lib/team-service";
import { teamPayloadSchema } from "@/lib/validation";

export async function GET() {
  const authResult = await requireApiAdmin();
  if (authResult.errorResponse) return authResult.errorResponse;

  const teams = await getAllTeamsSummary();
  return NextResponse.json({ teams });
}

export async function POST(request: NextRequest) {
  const authResult = await requireApiAdmin();
  if (authResult.errorResponse) return authResult.errorResponse;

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
    const created = await prisma.$transaction(async (tx) => {
      const duplicate = await tx.team.findUnique({
        where: { name: data.name },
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
      await checkFixedTeam(tx, finalMemberIds);

      const team = await tx.team.create({
        data: {
          name: data.name,
          color: data.color,
          description: data.description || null,
        },
      });

      if (finalMemberIds.length > 0) {
        await tx.teamMember.createMany({
          data: finalMemberIds.map((userId) => ({
            teamId: team.id,
            userId,
          })),
        });
      }

      return team;
    });

    return NextResponse.json({ id: created.id }, { status: 201 });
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
