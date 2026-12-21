import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as assignments } from "@/app/api/annotator/assignments/route";
import { POST as progress } from "@/app/api/annotator/assignments/[id]/progress/route";
import { GET as users } from "@/app/api/annotator/users/route";
import { toAnnotatorAssignment } from "../annotator-api";
import { annotationProgressSchema, annotatorUserIdsSchema } from "../validation";

afterEach(() => vi.unstubAllEnvs());

describe("annotator API", () => {
  it("denies missing, short, shared or wrong tokens before querying the DB", async () => {
    const ctx = { params: Promise.resolve({ id: "a" }) };
    const cases: [string, string][] = [
      ["", "y".repeat(32)],
      ["short", "short"],
      ["r".repeat(32), "r".repeat(32)], // same as the recorder's token
      ["k".repeat(32), "y".repeat(32)],
    ];
    for (const [key, sent] of cases) {
      vi.stubEnv("ANNOTATOR_API_TOKEN", key);
      vi.stubEnv("RECORDER_API_TOKEN", "r".repeat(32));
      const req = () => new Request("http://localhost/?ids=a", {
        method: "GET", headers: { Authorization: "Bearer " + sent },
      });
      expect((await assignments(req())).status).toBe(401);
      expect((await users(req())).status).toBe(401);
      expect((await progress(req(), ctx)).status).toBe(401);
    }
  });

  it("takes counts only and validates ids", () => {
    const ok = { status: "DONE", segments: 3, done: 3, minutes: 1.5, rev: 0 };
    expect(annotationProgressSchema.safeParse(ok).success).toBe(true);
    expect(annotationProgressSchema.safeParse({ ...ok, text: "hello" }).success).toBe(false);
    expect(annotationProgressSchema.safeParse({ ...ok, status: "CANCELLED" }).success).toBe(false);
    expect(annotationProgressSchema.safeParse({ ...ok, segments: -1 }).success).toBe(false);
    expect(annotatorUserIdsSchema.parse("a, b,a,,")).toEqual(["a", "b"]);
    expect(annotatorUserIdsSchema.safeParse("").success).toBe(false);
  });

  it("returns the shape the annotator reads", () => {
    const base = {
      id: "a1", recordingId: "r1", userId: "u1", role: "SECOND" as const, status: "ASSIGNED" as const,
      pilotId: null, tasks: [], dueAt: null, segments: 0, done: 0, minutes: 0, rev: 0,
      progressAt: null, createdById: "x", createdAt: new Date(), updatedAt: new Date(),
    };
    expect(toAnnotatorAssignment(base)).toEqual({
      id: "a1", sessionId: "r1", userId: "u1", role: "SECOND", status: "ASSIGNED",
    });
    expect(
      toAnnotatorAssignment({ ...base, pilotId: "P1", tasks: ["asr"], dueAt: new Date("2099-01-01T00:00:00Z") }),
    ).toMatchObject({ pilotId: "P1", tasks: ["asr"], dueAt: "2099-01-01T00:00:00.000Z" });
  });
});
