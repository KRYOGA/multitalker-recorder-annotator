// Run on the recorder host with a trusted DATABASE_URL. No public upload endpoint.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";

const [, , folder, pilot] = process.argv;
if (!folder || !process.env.DATABASE_URL)
  throw Error(
    "DATABASE_URL is required. Usage: node scripts/import-reviews.mjs SESSION_DIR [PILOT_DRAFT_JSON]",
  );
const aligned = resolve(folder, "aligned");
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const meta = read(join(folder, "session.json"));
const draft = read(pilot || join(aligned, "asr_draft.json"));
const digest = createHash("sha1")
  .update(readFileSync(join(aligned, "alignment.json")))
  .digest("hex");
if (
  !meta.session_id ||
  !meta.schedule?.sessionId ||
  draft.source?.recorder_session !== meta.session_id ||
  draft.source.alignment_sha1 !== digest
)
  throw Error("Recording or alignment does not match this draft.");
const db = new PrismaClient();
try {
  const attempt = await db.attempt.findUniqueOrThrow({
    where: { localRecordingId: meta.session_id },
    select: {
      id: true,
      success: true,
      recordingId: true,
      speakerIds: true,
      reviews: { select: { id: true } },
    },
  });
  if (
    !attempt.success ||
    attempt.recordingId !== meta.schedule.sessionId ||
    attempt.reviews.length
  )
    throw Error("Expected a successful, matching, unimported take.");
  const devices = new Map(Object.entries(meta.schedule.devices));
  const groups = new Map();
  for (const [key, userId] of devices) {
    if (
      !key ||
      /[\\/]/.test(key) ||
      meta.devices[key]?.speaker_id !== userId ||
      !attempt.speakerIds.includes(userId) ||
      groups.has(userId)
    )
      throw Error("Invalid speaker mapping.");
    groups.set(userId, []);
  }
  if (!groups.size || groups.size !== attempt.speakerIds.length)
    throw Error("Incomplete speaker mapping.");
  for (const segment of draft.segments) {
    const { start, end, text } = segment;
    const speaker = segment.speaker_id;
    const device =
      segment.device ??
      (speaker &&
        ([...devices].find(([, id]) => id === speaker)?.[0] ?? speaker));
    if (!devices.has(device)) {
      if (Object.hasOwn(meta.devices, device)) continue; // room or AI mic
      throw Error("Unknown speaker in draft.");
    }
    if (
      !Number.isFinite(start) ||
      start < 0 ||
      !Number.isFinite(end) ||
      end <= start ||
      typeof text !== "string" ||
      text.length > 10000
    )
      throw Error("Invalid ASR segment.");
    const audio = execFileSync(
      "ffmpeg",
      [
        "-v",
        "error",
        "-nostdin",
        "-ss",
        String(start),
        "-i",
        join(aligned, device + ".wav"),
        "-t",
        String(end - start),
        "-map_metadata",
        "-1",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-b:a",
        "48k",
        "-f",
        "mp3",
        "pipe:1",
      ],
      { maxBuffer: 4 * 1024 * 1024 },
    );
    if (audio.length < 100) throw Error("Empty audio clip.");
    groups.get(devices.get(device)).push({
      startMs: Math.round(start * 1000),
      endMs: Math.round(end * 1000),
      asrText: text,
      audio,
    });
  }
  const writes = [];
  for (const [userId, segments] of groups) {
    if (!segments.length)
      throw Error("Missing speech for a participant. Check the ASR draft.");
    writes.push(
      db.speakerReview.create({
        data: {
          attemptId: attempt.id,
          userId,
          segments: { createMany: { data: segments } },
        },
        select: { id: true },
      }),
    );
  }
  await db.$transaction(writes);
  console.log("Imported speaker reviews:", writes.length);
} finally {
  await db.$disconnect();
}
