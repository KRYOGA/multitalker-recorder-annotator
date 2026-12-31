import { autoBook } from "@/lib/auto-book";
import { RecordingStatus } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth-helpers";

import { prisma } from "@/lib/prisma";
import { recordingStatusSchema } from "@/lib/validation";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const authResult = await requireApiAdmin();
  if (authResult.errorResponse) return authResult.errorResponse;

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "リクエスト形式が不正です。" },
      { status: 400 },
    );
  }

  const parsed = recordingStatusSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "ステータスの指定が不正です。" },
      { status: 400 },
    );
  }

  const nextStatus = parsed.data.status as RecordingStatus;
  const updated = await prisma.recording.updateMany({
    where: { id, attempts: { none: { success: true } } },
    data: {
      status: nextStatus,
      confirmedStartAt: null,
      confirmedEndAt: null,
      supervisorIds: [],
      calendarSequence: { increment: 1 },
    },
  });
  if (!updated.count)
    return NextResponse.json(
      { error: "完了済みの録音は変更できません。" },
      { status: 409 },
    );
  if(nextStatus==="DRAFT") await autoBook();
  return NextResponse.json({ id, status: nextStatus });
}
