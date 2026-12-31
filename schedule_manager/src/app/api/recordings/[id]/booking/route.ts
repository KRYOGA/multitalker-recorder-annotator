import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth-helpers";
import { coverage, LEAD, loadContext, options } from "@/lib/plan";
import { prisma } from "@/lib/prisma";
import { assignNextPendingTheme, releaseTheme } from "@/lib/theme-service";
import { cancelBookingSchema, confirmBookingSchema } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };
const conflict = (error: string) =>
  NextResponse.json({ error }, { status: 409 });

export async function POST(request: NextRequest, context: Params) {
  const auth = await requireApiAdmin();
  if (auth.errorResponse) return auth.errorResponse;
  const { id } = await context.params;
  const parsed = confirmBookingSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success)
    return NextResponse.json(
      { error: "開始時刻は5分刻みで指定してください。" },
      { status: 400 },
    );
  const start = Date.parse(parsed.data.startAt);
  try {
    return await prisma.$transaction(
      async (tx) => {
        const rec = await tx.recording.findUnique({
          where: { id },
          include: { participants: true, team: { include: { members: true } } },
        });
        if (!rec || rec.status === "CANCELLED")
          return conflict("予約対象が見つかりません。");
        if (
          !rec.team ||
          rec.team.members.length !== 4 ||
          !rec.participants.every((p) =>
            rec.team!.members.some((m) => m.userId === p.userId),
          )
        )
          return conflict("固定チームの話者4名を確認してください。");
        if (
          (parsed.data.proposalOnly && rec.status !== "DRAFT") ||
          (parsed.data.expectedStatus &&
            rec.status !== parsed.data.expectedStatus) ||
          (parsed.data.expectedSequence !== undefined &&
            rec.calendarSequence !== parsed.data.expectedSequence)
        )
          return conflict(
            "別の管理者が日程を変更済みです。画面を更新してください。",
          );
        const ctx = await loadContext(tx, id);
        if (!Number.isFinite(ctx.start))
          return conflict("管理画面で録音対象期間を設定してください。");
        const now = Date.now();
        if (
          start < now ||
          (start < now + LEAD &&
            (parsed.data.proposalOnly || !parsed.data.directlyConfirmed))
        )
          return conflict(
            "開始まで12時間未満の場合、参加者全員に直接確認してから手動確定してください。",
          );
        const slot = options(ctx, rec, now, start).candidates[0];
        if (!slot)
          return conflict(
            "予約条件を満たしません。対象期間・話者と管理者の空き時間・休憩・日次上限・録音結果を確認してください。",
          );
        const supervisorIds = coverage(
          ctx,
          rec.participants.map((p) => p.userId),
          start,
          slot.recordingEndMs,
        );
        if (!supervisorIds.length)
          return conflict("立ち会い管理者が不足しています。");
        const updated = await tx.recording.update({
          where: { id },
          data: {
            status: "CONFIRMED",
            confirmedStartAt: new Date(start),
            confirmedEndAt: new Date(slot.recordingEndMs),
            beforeBufferMinutes: 0,
            afterBufferMinutes: 0,
            supervisorIds,
            calendarSequence: { increment: 1 },
          },
        });
        await assignNextPendingTheme(tx, {
          teamId: rec.team.id,
          recordingId: id,
        });
        return NextResponse.json(updated);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034")
      return conflict("他の操作と競合しました。再読み込みしてください。");
    throw e;
  }
}

export async function DELETE(request: NextRequest, context: Params) {
  const auth = await requireApiAdmin();
  if (auth.errorResponse) return auth.errorResponse;
  const { id } = await context.params;
  // The body is optional; an empty body cancels without a revision check.
  const text = await request.text().catch(() => "");
  let raw: unknown = undefined;
  try {
    raw = text ? JSON.parse(text) : undefined;
  } catch {
    raw = null;
  }
  const parsed = cancelBookingSchema.safeParse(raw);
  if (!parsed.success)
    return NextResponse.json(
      { error: "リクエスト形式が不正です。" },
      { status: 400 },
    );
  const { expectedSequence } = parsed.data;
  const result = await prisma.$transaction(
    async (tx) => {
      const change = await tx.recording.updateMany({
        where: {
          id,
          status: "CONFIRMED",
          attempts: { none: { success: true } },
          calendarSequence: expectedSequence,
        },
        data: {
          status: "DRAFT",
          confirmedStartAt: null,
          confirmedEndAt: null,
          supervisorIds: [],
          calendarSequence: { increment: 1 },
        },
      });
      if (change.count) await releaseTheme(tx, id);
      return change;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
  if (result.count) return NextResponse.json({ id, status: "DRAFT" });
  const current =
    expectedSequence === undefined
      ? null
      : await prisma.recording.findUnique({
          where: { id },
          select: { calendarSequence: true },
        });
  return conflict(
    current && current.calendarSequence !== expectedSequence
      ? "別の管理者が日程を変更済みです。画面を更新してください。"
      : "キャンセル可能な予約がありません。",
  );
}
