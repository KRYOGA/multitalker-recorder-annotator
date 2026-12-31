import { autoBook } from "@/lib/auto-book";
import { RecordingStatus } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/auth-helpers";
import { findAvailabilityEditWarnings } from "@/lib/booking";
import { prisma } from "@/lib/prisma";
import { availabilityPayloadSchema } from "@/lib/validation";

async function loadUserScheduleContext(userId: string) {
  const now = new Date();
  const [availabilities, futureConfirmed] = await Promise.all([
    prisma.availability.findMany({
      where: { userId },
      select: { startAt: true, endAt: true },
    }),
    prisma.recording.findMany({
      where: {
        status: RecordingStatus.CONFIRMED,
        confirmedStartAt: { not: null },
        confirmedEndAt: { not: null, gt: now },
        OR: [{participants: { some: { userId } }},{supervisorIds:{has:userId}}],
      },
      select: {
        id: true,
        title: true,
        confirmedStartAt: true,
        confirmedEndAt: true,
        beforeBufferMinutes: true,
        afterBufferMinutes: true,
      },
      orderBy: { confirmedStartAt: "asc" },
    }),
  ]);

  return {
    intervals: availabilities.map((a) => ({
      startMs: a.startAt.getTime(),
      endMs: a.endAt.getTime(),
    })),
    futureConfirmed: futureConfirmed.map((r) => ({
      id: r.id,
      title: r.title,
      confirmedStartAt: r.confirmedStartAt!,
      confirmedEndAt: r.confirmedEndAt!,
      beforeBufferMinutes: r.beforeBufferMinutes,
      afterBufferMinutes: r.afterBufferMinutes,
    })),
  };
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const authResult = await requireApiAuth();
  if (authResult.errorResponse) return authResult.errorResponse;

  const { id } = await context.params;
  const existing = await prisma.availability.findUnique({ where: { id } });

  if (!existing || existing.userId !== authResult.user.id) {
    return NextResponse.json({ error: "対象の枠が見つかりません。" }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "リクエスト形式が不正です。" }, { status: 400 });
  }

  const parsed = availabilityPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "入力値が不正です。" },
      { status: 400 },
    );
  }

  const newStart = new Date(parsed.data.startAt);
  const newEnd = new Date(parsed.data.endAt);
  const userId = authResult.user.id;

  const beforeCtx = await loadUserScheduleContext(userId);

  const updated = await prisma.$transaction(async (tx) => {
    const overlapping = await tx.availability.findMany({
      where: {
        userId,
        id: { not: id },
        startAt: { lte: newEnd },
        endAt: { gte: newStart },
      },
    });

    let mergedStart = newStart;
    let mergedEnd = newEnd;
    for (const item of overlapping) {
      if (item.startAt < mergedStart) mergedStart = item.startAt;
      if (item.endAt > mergedEnd) mergedEnd = item.endAt;
    }

    if (overlapping.length > 0) {
      await tx.availability.deleteMany({
        where: { id: { in: overlapping.map((o) => o.id) } },
      });
    }

    return tx.availability.update({
      where: { id },
      data: {
        startAt: mergedStart,
        endAt: mergedEnd,
      },
    });
  });

  await autoBook();
  const afterAvailabilities = await prisma.availability.findMany({
    where: { userId },
    select: { startAt: true, endAt: true },
  });

  const warnings = findAvailabilityEditWarnings({
    beforeAvailabilities: beforeCtx.intervals,
    afterAvailabilities: afterAvailabilities.map((a) => ({
      startMs: a.startAt.getTime(),
      endMs: a.endAt.getTime(),
    })),
    affectedRange: {
      startMs: Math.min(existing.startAt.getTime(), newStart.getTime()),
      endMs: Math.max(existing.endAt.getTime(), newEnd.getTime()),
    },
    futureConfirmedRecordings: beforeCtx.futureConfirmed,
  });

  return NextResponse.json({
    availability: {
      id: updated.id,
      startAt: updated.startAt.toISOString(),
      endAt: updated.endAt.toISOString(),
    },
    warnings: warnings.map((w) => ({
      recordingId: w.id,
      title: w.title,
      confirmedStartAt: w.confirmedStartAt.toISOString(),
      confirmedEndAt: w.confirmedEndAt.toISOString(),
    })),
  });
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const authResult = await requireApiAuth();
  if (authResult.errorResponse) return authResult.errorResponse;

  const { id } = await context.params;
  const existing = await prisma.availability.findUnique({ where: { id } });

  if (!existing || existing.userId !== authResult.user.id) {
    return NextResponse.json({ error: "対象の枠が見つかりません。" }, { status: 404 });
  }

  const userId = authResult.user.id;
  const beforeCtx = await loadUserScheduleContext(userId);

  await prisma.availability.delete({ where: { id } });

  await autoBook();
  const afterAvailabilities = await prisma.availability.findMany({
    where: { userId },
    select: { startAt: true, endAt: true },
  });

  const warnings = findAvailabilityEditWarnings({
    beforeAvailabilities: beforeCtx.intervals,
    afterAvailabilities: afterAvailabilities.map((a) => ({
      startMs: a.startAt.getTime(),
      endMs: a.endAt.getTime(),
    })),
    affectedRange: {
      startMs: existing.startAt.getTime(),
      endMs: existing.endAt.getTime(),
    },
    futureConfirmedRecordings: beforeCtx.futureConfirmed,
  });

  return NextResponse.json({
    ok: true,
    warnings: warnings.map((w) => ({
      recordingId: w.id,
      title: w.title,
      confirmedStartAt: w.confirmedStartAt.toISOString(),
      confirmedEndAt: w.confirmedEndAt.toISOString(),
    })),
  });
}
