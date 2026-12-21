import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireRecorder, recordResult, conflict } from "@/lib/recorder";
import { recorderResult } from "@/lib/validation";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const denied = requireRecorder(request);
  if (denied) return denied;
  const parsed = recorderResult.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid result" }, { status: 400 });
  const { id } = await context.params;
  const data = parsed.data;
  try {
    return await prisma.$transaction(tx => recordResult(tx, {
      id, start: data.startTime, success: data.status === "completed", memo: "",
    }, {
      localRecordingId: data.recordingId, durationSeconds: data.durationSeconds,
      bookingVersion: data.version,
    }), { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
      return conflict("結果は登録済みです。");
    throw e;
  }
}
