import { autoBook } from "@/lib/auto-book";
import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";
import {
  ThemeError,
  createPendingTheme,
  deletePendingTheme,
  getThemesOverview,
  importThemesCsv,
  reorderPendingThemes,
  updatePendingTheme,
} from "@/lib/theme-service";
import { themeActionSchema } from "@/lib/validation";

export async function GET() {
  const auth = await requireApiAdmin();
  if (auth.errorResponse) return auth.errorResponse;

  const overview = await getThemesOverview(prisma);
  return NextResponse.json(overview);
}

export async function POST(request: Request) {
  const auth = await requireApiAdmin();
  if (auth.errorResponse) return auth.errorResponse;

  const parsed = themeActionSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    const message =
      parsed.error.issues[0]?.message ?? "入力内容を確認してください。";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  const data = parsed.data;

  try {
    const result = await prisma.$transaction(
      async (tx) => {
        if ("expectedTitles" in data && data.expectedTitles) {
          const waiting = await tx.pendingTheme.findMany({
            where: { teamId: data.teamId },
            orderBy: { position: "asc" },
            select: { title: true },
          });
          const expected = data.expectedTitles;
          if (waiting.length !== expected.length ||
              waiting.some((row, index) => row.title !== expected[index])) {
            throw new ThemeError("テーマの順番が変わりました。再読み込みしてください。", 409);
          }
        }
        switch (data.action) {
          case "create":
            return createPendingTheme(tx, {
              teamId: data.teamId,
              title: data.title,
              description: data.description,
              pro: data.pro,
              con: data.con,
              createdById: auth.user.id,
            });
          case "update":
            return updatePendingTheme(tx, {
              teamId: data.teamId,
              position: data.position,
              title: data.title,
              description: data.description,
              pro: data.pro,
              con: data.con,
            });
          case "delete":
            await deletePendingTheme(tx, {
              teamId: data.teamId,
              position: data.position,
            });
            return { ok: true };
          case "reorder":
            await reorderPendingThemes(tx, {
              teamId: data.teamId,
              positions: data.positions,
            });
            return { ok: true };
          case "import_csv":
            return importThemesCsv(tx, {
              csv: data.csv,
              createdById: auth.user.id,
            });
        }
      },
      { timeout: 30000, isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    await autoBook();
    const overview = await getThemesOverview(prisma);
    return NextResponse.json({ ok: true, result, ...overview });
  } catch (error) {
    if (error instanceof ThemeError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") {
        return NextResponse.json(
          { error: "テーマ名が重複しています。別の名前を指定してください。" },
          { status: 409 },
        );
      }
      if (error.code === "P2034") {
        return NextResponse.json(
          { error: "他の操作と競合しました。再読み込みしてください。" },
          { status: 409 },
        );
      }
    }
    throw error;
  }
}
