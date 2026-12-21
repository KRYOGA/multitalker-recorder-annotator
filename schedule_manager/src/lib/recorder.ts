import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";

export function requireRecorder(request: Request) {
  const key = process.env.RECORDER_API_TOKEN;
  const value = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from("Bearer " + key);
  if (!key || key.length < 32 || value.length !== expected.length ||
      !timingSafeEqual(value, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
}

type Booking = Prisma.RecordingGetPayload<{
  include: { participants: true; topic: true };
}>;

// Bind offline results to the exact booking, including changes at the same time.
export function bookingVersion(r: Booking) {
  return createHash("sha256").update(JSON.stringify([
    r.id, r.calendarSequence, r.confirmedStartAt, r.confirmedEndAt, r.teamId,
    r.participants.map(p => p.userId).sort(), r.topic?.title, r.topic?.description,
  ])).digest("hex");
}

export function conflict(error: string) {
  return NextResponse.json({ error }, { status: 409 });
}

type Result = { id: string; start: string; success: boolean; memo: string };
type Source = { localRecordingId: string; durationSeconds: number; bookingVersion: string };

export async function recordResult(tx: Prisma.TransactionClient, data: Result, source?: Source) {
  if (source) {
    const prior = await tx.attempt.findUnique({
      where: { localRecordingId: source.localRecordingId },
    });
    if (prior) {
      if (prior.recordingId === data.id && prior.startAt.toISOString() === data.start &&
          prior.success === data.success && prior.bookingVersion === source.bookingVersion &&
          prior.durationSeconds === source.durationSeconds)
        return NextResponse.json({ id: prior.id });
      return conflict("録音IDが使用済みです。");
    }
  }
  const rec = await tx.recording.findUnique({
    where: { id: data.id },
    include: { participants: true, topic: true },
  });
  if (!rec?.topic) return conflict("先にトピックを登録してください。");
  if (rec.status !== "CONFIRMED" || !rec.confirmedStartAt || !rec.confirmedEndAt ||
      rec.confirmedStartAt.toISOString() !== data.start ||
      (source && bookingVersion(rec) !== source.bookingVersion))
    return conflict("予約が変更されています。");
  if (+rec.confirmedEndAt > Date.now())
    return NextResponse.json({ error: "予約終了前です。" }, { status: source ? 425 : 409 });
  const inserted = await tx.attempt.create({
    data: {
      recordingId: data.id,
      startAt: rec.confirmedStartAt,
      endAt: rec.confirmedEndAt,
      speakerIds: rec.participants.map(p => p.userId),
      success: data.success,
      memo: data.memo,
      ...source,
    },
  });
  await tx.recording.update({
    where: { id: data.id },
    data: data.success ? { updatedAt: new Date() } : {
      status: "DRAFT", confirmedStartAt: null, confirmedEndAt: null,
      supervisorIds: [], calendarSequence: { increment: 1 },
    },
  });
  return NextResponse.json({ id: inserted.id });
}
