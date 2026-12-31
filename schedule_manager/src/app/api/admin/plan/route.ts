import { autoBook } from "@/lib/auto-book";
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { requireApiAdmin } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";
import { jstDateStartToUtc, jstDateEndExclusiveToUtc } from "@/lib/jst";
import { planActionSchema } from "@/lib/validation";

import { conflict, recordResult } from "@/lib/recorder";

export async function POST(request: Request) {
  const auth = await requireApiAdmin();
  if (auth.errorResponse) return auth.errorResponse;
  const parsed = planActionSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success)
    return NextResponse.json(
      { error: "入力内容を確認してください。" },
      { status: 400 },
    );
  const data = parsed.data;
  try {
    const response = await prisma.$transaction(
      async (tx) => {
        if (data.action === "project") {
          const project = {
            name: data.name,
            startAt: jstDateStartToUtc(data.start),
            endExclusive: jstDateEndExclusiveToUtc(data.end),
          };
          if (project.startAt >= project.endExclusive)
            return conflict("終了日は開始日以降にしてください。");
          if (
            await tx.recording.count({
              where: {
                status: "CONFIRMED",
                OR: [
                  { confirmedStartAt: { lt: project.startAt } },
                  { confirmedEndAt: { gt: project.endExclusive } },
                ],
              },
            })
          )
            return conflict("確定済みの録音を含む期間を指定してください。");
          await tx.project.upsert({
            where: { id: 1 },
            create: project,
            update: project,
          });
        } else if (data.action === "topic") {
          const row = { title: data.title, description: data.description };
          if (await tx.attempt.count({ where: { recordingId: data.id } }))
            return conflict("録音後のトピックは変更できません。");
          await tx.topic.upsert({
            where: { recordingId: data.id },
            create: { recordingId: data.id, ...row },
            update: row,
          });
        } else {
          return recordResult(tx, data);
        }
        return NextResponse.json({ ok: true });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    if(response.ok && data.action !== "topic") await autoBook();
    return response;
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      ["P2034", "P2002", "P2003", "P2025"].includes(error.code)
    )
      return conflict("トピック名の重複または同時更新を確認してください。");
    throw error;
  }
}
