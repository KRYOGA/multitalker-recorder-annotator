import { it, expect, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { prisma } from "../prisma";
import { changeReview, ownedReview } from "../speaker-review";
import { reviewChangeSchema } from "../validation";
import { GET } from "@/app/api/reviews/[id]/audio/route";

let viewer = "";
vi.mock("@/lib/auth-helpers", () => ({
  requireApiAuth: async () => ({ user: { id: viewer } }),
}));
it("requires an explicit action and revision", () => {
  expect(reviewChangeSchema.safeParse({ action: "submit" }).success).toBe(
    false,
  );
  expect(
    reviewChangeSchema.safeParse({ action: "confirm", version: 0, text: "x" })
      .success,
  ).toBe(false);
});
const db = new URL(process.env.DATABASE_URL ?? "postgresql://localhost/test");
it.skipIf(
  !["localhost", "127.0.0.1"].includes(db.hostname) ||
    !/^review_test_\d+$/.test(db.searchParams.get("schema") ?? ""),
)(
  "imports aligned clips, isolates speakers and locks a complete submission",
  async () => {
    const a = randomUUID(),
      b = randomUUID(),
      take = randomUUID();
    await prisma.user.createMany({
      data: [a, b].map((id) => ({ id, email: id + "@example.test" })),
    });
    const startAt = new Date(),
      endAt = new Date(+startAt + 60000);
    const r = await prisma.recording.create({
      data: {
        title: "Test",
        durationMinutes: 1,
        createdById: a,
        attempts: {
          create: {
            startAt,
            endAt,
            speakerIds: [a, b],
            success: true,
            memo: "",
            localRecordingId: take,
          },
        },
      },
    });
    const folder = mkdtempSync(join(tmpdir(), "speaker-test-"));
    mkdirSync(join(folder, "aligned"));
    const write = (file: string, data: unknown) =>
      writeFileSync(join(folder, file), JSON.stringify(data));
    write("session.json", {
      session_id: take,
      schedule: { sessionId: r.id, devices: { micA: a, micB: b } },
      devices: { micA: { speaker_id: a }, micB: { speaker_id: b } },
    });
    write("aligned/alignment.json", {});
    for (const mic of ["micA", "micB"])
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "sine=duration=1",
        join(folder, "aligned", mic + ".wav"),
      ]);
    write("aligned/asr_draft.json", {
      source: {
        recorder_session: take,
        alignment_sha1: createHash("sha1").update("{}").digest("hex"),
      },
      segments: [
        { device: "micA", start: 0, end: 0.5, text: "原文" },
        { device: "micB", start: 0, end: 1, text: "別の話者" },
      ],
    });
    execFileSync(process.execPath, ["scripts/import-reviews.mjs", folder]);
    const review = await prisma.speakerReview.findFirstOrThrow({
      where: ownedReview(a),
      include: { segments: true },
    });
    const { id } = review,
      segmentId = review.segments[0].id;
    expect(review.segments).toHaveLength(1);
    const clip = () =>
      GET(new Request("http://localhost/"), {
        params: Promise.resolve({ id: segmentId }),
      });
    viewer = b;
    expect((await clip()).status).toBe(404);
    viewer = a;
    expect((await (await clip()).arrayBuffer()).byteLength).toBeGreaterThan(
      100,
    );
    const edit = { action: "confirm", version: 0, segmentId, text: "修正" };
    expect(await changeReview(b, id, edit)).toBe(false);
    expect(await changeReview(a, id, { action: "submit", version: 0 })).toBe(
      false,
    );
    expect(await changeReview(a, id, edit)).toBe(true);
    expect(await changeReview(a, id, edit)).toBe(false);
    expect(await changeReview(a, id, { action: "submit", version: 1 })).toBe(
      true,
    );
    expect(await changeReview(a, id, { ...edit, version: 2 })).toBe(false);
    expect(
      await prisma.reviewSegment.findUnique({ where: { id: segmentId } }),
    ).toMatchObject({ asrText: "原文", correctedText: "修正" });
  },
  20000,
);
