import { Prisma, RecordingStatus } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAdmin, requireApiAuth } from "@/lib/auth-helpers";

import { jstDateStartToUtc } from "@/lib/jst";
import { prisma } from "@/lib/prisma";
import { getRecordingDetailWithCandidates } from "@/lib/recording-service";
import { recordingPayloadSchema } from "@/lib/validation";

class EditConflictError extends Error {
  constructor(message: string) {
    super(message);
  }
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const authResult = await requireApiAuth();
  if (authResult.errorResponse) return authResult.errorResponse;

  const { id } = await context.params;
  const detail = await getRecordingDetailWithCandidates(id);
  if (!detail) {
    return NextResponse.json(
      { error: "Recordingが見つかりません。" },
      { status: 404 },
    );
  }

  return NextResponse.json(detail);
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const authResult = await requireApiAdmin();
  if (authResult.errorResponse) return authResult.errorResponse;

  const { id } = await context.params;
  const existing = await prisma.recording.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json(
      { error: "Recordingが見つかりません。" },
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

  const parsed = recordingPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "入力値が不正です。" },
      { status: 400 },
    );
  }

  const data = parsed.data;
  try {
    await prisma.$transaction(
      async (tx) => {
        const current = await tx.recording.findUnique({
          where: { id },
          include: { team: { include: { members: true } } },
        });
        if (
          !current ||
          current.teamId !== data.teamId ||
          !current.team ||
          current.team.members.length !== 4 ||
          current.team.members.some(
            (m) => !data.participantIds.includes(m.userId),
          )
        )
          throw new EditConflictError("固定チームの変更はできません。");
        const nextConfirmedEndAt = current.confirmedEndAt;
        const teamId = current.teamId;
        if (current.status === RecordingStatus.CONFIRMED) {
          if (
            (current.searchStartDate?.getTime() ?? null) !==
              (data.searchStartDate
                ? +jstDateStartToUtc(data.searchStartDate)
                : null) ||
            (current.searchEndDate?.getTime() ?? null) !==
              (data.searchEndDate
                ? +jstDateStartToUtc(data.searchEndDate)
                : null)
          )
            throw new EditConflictError(
              "対象期間を変更するには予約をキャンセルしてください。",
            );
          await tx.recording.update({
            where: { id },
            data: {
              title: data.title,
              location: data.location || null,
              notes: data.notes || null,
            },
          });
          return;
        }
        await tx.recording.update({
          where: { id },
          data: {
            title: data.title,
            durationMinutes: data.durationMinutes,
            beforeBufferMinutes: data.beforeBufferMinutes,
            afterBufferMinutes: data.afterBufferMinutes,
            location: data.location || null,
            notes: data.notes || null,
            searchStartDate: data.searchStartDate
              ? jstDateStartToUtc(data.searchStartDate)
              : null,
            searchEndDate: data.searchEndDate
              ? jstDateStartToUtc(data.searchEndDate)
              : null,
            teamId,
            confirmedEndAt: nextConfirmedEndAt,
          },
        });

        await tx.recordingParticipant.deleteMany({
          where: { recordingId: id },
        });
        await tx.recordingParticipant.createMany({
          data: data.participantIds.map((userId) => ({
            recordingId: id,
            userId,
          })),
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (err) {
    if (err instanceof EditConflictError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2034"
    ) {
      return NextResponse.json(
        { error: "他の操作と競合しました。もう一度お試しください。" },
        { status: 409 },
      );
    }
    throw err;
  }

  return NextResponse.json({ id });
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const authResult = await requireApiAdmin();
  if (authResult.errorResponse) return authResult.errorResponse;

  const { id } = await context.params;
  const existing = await prisma.recording.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json(
      { error: "Recordingが見つかりません。" },
      { status: 404 },
    );
  }

  const result = await prisma.recording.deleteMany({
    where: {
      id,
      status: { not: "CONFIRMED" },
      attempts: { none: {} },
      annotations: { none: {} },
    },
  });
  if (!result.count)
    return NextResponse.json(
      { error: "予約中または録音履歴のあるセッションは削除できません。" },
      { status: 409 },
    );
  return NextResponse.json({ ok: true });
}
