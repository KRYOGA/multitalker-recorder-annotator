import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { jstDateStartToUtc, jstDateEndExclusiveToUtc } from "@/lib/jst";
import { bookingVersion, requireRecorder } from "@/lib/recorder";
import { recorderDate } from "@/lib/validation";

export async function GET(request: Request) {
  const denied = requireRecorder(request);
  if (denied) return denied;
  const date = recorderDate.safeParse(new URL(request.url).searchParams.get("date"));
  if (!date.success) return NextResponse.json({ error: "Invalid date" }, { status: 400 });
  const rows = await prisma.recording.findMany({
    where: {
      status: "CONFIRMED",
      confirmedStartAt: { gte: jstDateStartToUtc(date.data), lt: jstDateEndExclusiveToUtc(date.data) },
      attempts: { none: { success: true } },
      topic: { isNot: null }, teamId: { not: null },
    },
    orderBy: { confirmedStartAt: "asc" },
    include: {
      participants: { include: { user: { select: { name: true } } }, orderBy: { userId: "asc" } }, topic: true,
      team: { select: {
        name: true,
        recordings: { select: { id: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
      } },
    },
  });
  const sessions = rows.map(r => ({
    sessionId: r.id, team: r.team!.name,
    sessionNumber: r.team!.recordings.findIndex(item => item.id === r.id) + 1,
    startTime: r.confirmedStartAt!.toISOString(), durationMinutes: r.durationMinutes,
    participants: r.participants.map(p => p.userId),
    participantNames: r.participants.map(p => p.user.name),
    topicId: r.topic!.recordingId, version: bookingVersion(r),
  }));
  return NextResponse.json({ sessions }, { headers: { "Cache-Control": "private, no-store" } });
}
