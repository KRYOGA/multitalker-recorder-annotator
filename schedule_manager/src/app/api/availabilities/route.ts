import { autoBook } from "@/lib/auto-book";
import { RecordingStatus } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/auth-helpers";
import {
  getJstTodayStr,
  jstDateEndExclusiveToUtc,
  jstDateStartToUtc,
} from "@/lib/jst";
import { prisma } from "@/lib/prisma";
import { availabilityPayloadSchema } from "@/lib/validation";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(request: NextRequest) {
  const authResult = await requireApiAuth();
  if (authResult.errorResponse) return authResult.errorResponse;

  const { searchParams } = new URL(request.url);
  const fromParam = searchParams.get("from");
  const toParam = searchParams.get("to");

  const today = getJstTodayStr();
  const fromStr = fromParam && DATE_RE.test(fromParam) ? fromParam : today;
  const toStr = toParam && DATE_RE.test(toParam) ? toParam : fromStr;

  const rangeStart = jstDateStartToUtc(fromStr);
  const rangeEnd = jstDateEndExclusiveToUtc(toStr);

  const [availabilities, confirmedRecordings] = await Promise.all([
    prisma.availability.findMany({
      where: {
        userId: authResult.user.id,
        startAt: { lt: rangeEnd },
        endAt: { gt: rangeStart },
      },
      orderBy: { startAt: "asc" },
    }),
    prisma.recording.findMany({
      where: {
        status: RecordingStatus.CONFIRMED,
        confirmedStartAt: { not: null, lt: rangeEnd },
        confirmedEndAt: { not: null, gt: rangeStart },
        OR: [{participants:{some:{userId:authResult.user.id}}},{supervisorIds:{has:authResult.user.id}}],
      },
      select: {
        id: true,
        title: true,
        confirmedStartAt: true,
        confirmedEndAt: true,
        beforeBufferMinutes: true,
        afterBufferMinutes: true,
        location: true,
      },
      orderBy: { confirmedStartAt: "asc" },
    }),
  ]);

  return NextResponse.json({
    availabilities: availabilities.map((a) => ({
      id: a.id,
      startAt: a.startAt.toISOString(),
      endAt: a.endAt.toISOString(),
    })),
    confirmedRecordings: confirmedRecordings.map((r) => ({
      id: r.id,
      title: r.title,
      confirmedStartAt: r.confirmedStartAt!.toISOString(),
      confirmedEndAt: r.confirmedEndAt!.toISOString(),
      beforeBufferMinutes: r.beforeBufferMinutes,
      afterBufferMinutes: r.afterBufferMinutes,
      location: r.location,
    })),
  });
}

export async function POST(request: NextRequest) {
  const authResult = await requireApiAuth();
  if (authResult.errorResponse) return authResult.errorResponse;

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

  const created = await prisma.$transaction(async (tx) => {
    const overlapping = await tx.availability.findMany({
      where: {
        userId,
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

    return tx.availability.create({
      data: {
        userId,
        startAt: mergedStart,
        endAt: mergedEnd,
      },
    });
  });

  await autoBook();
  return NextResponse.json(
    {
      availability: {
        id: created.id,
        startAt: created.startAt.toISOString(),
        endAt: created.endAt.toISOString(),
      },
    },
    { status: 201 },
  );
}
