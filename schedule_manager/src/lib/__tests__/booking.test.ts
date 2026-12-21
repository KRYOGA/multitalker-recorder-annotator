import { describe, expect, it } from "vitest";
import {
  computeGlobalOverlapPairs,
  findAvailabilityEditWarnings,
  findBookingConflicts,
  intervalsOverlap,
} from "../booking";
import { jstDateTimeToUtc } from "../jst";

const d = (dateStr: string, timeStr: string) => jstDateTimeToUtc(dateStr, timeStr);

describe("booking conflict detection", () => {
  it("treats touching boundary intervals as non-overlapping", () => {
    expect(
      intervalsOverlap(
        { startMs: d("2026-12-15", "10:00").getTime(), endMs: d("2026-12-15", "10:30").getTime() },
        { startMs: d("2026-12-15", "10:30").getTime(), endMs: d("2026-12-15", "11:00").getTime() },
      ),
    ).toBe(false);

    expect(
      intervalsOverlap(
        { startMs: d("2026-12-15", "10:00").getTime(), endMs: d("2026-12-15", "10:35").getTime() },
        { startMs: d("2026-12-15", "10:30").getTime(), endMs: d("2026-12-15", "11:00").getTime() },
      ),
    ).toBe(true);
  });

  it("detects same-participant conflicts including before/after buffers", () => {
    // Existing Rec A: 10:00-10:15 with 15m after buffer -> blocked until 10:30
    const recA = {
      id: "rec-a",
      title: "Rec A",
      participantIds: ["u1", "u2"],
      confirmedStartAt: d("2026-12-15", "10:00"),
      confirmedEndAt: d("2026-12-15", "10:15"),
      beforeBufferMinutes: 0,
      afterBufferMinutes: 15,
    };

    // Target starting at 10:20 (with u2) overlaps Rec A's after-buffer -> conflict
    const conflictRes = findBookingConflicts(
      {
        id: "rec-b",
        participantIds: ["u2", "u3"],
        confirmedStartAt: d("2026-12-15", "10:20"),
        confirmedEndAt: d("2026-12-15", "10:35"),
        beforeBufferMinutes: 0,
        afterBufferMinutes: 15,
      },
      [recA],
    );
    expect(conflictRes.participantConflicts).toHaveLength(1);
    expect(conflictRes.participantConflicts[0].conflictingUserIds).toEqual(["u2"]);
    expect(conflictRes.globalOverlaps).toHaveLength(0);

    // Target starting at 10:30 touches 10:30 boundary -> allowed
    const cleanRes = findBookingConflicts(
      {
        id: "rec-b",
        participantIds: ["u2", "u3"],
        confirmedStartAt: d("2026-12-15", "10:30"),
        confirmedEndAt: d("2026-12-15", "10:45"),
        beforeBufferMinutes: 0,
        afterBufferMinutes: 15,
      },
      [recA],
    );
    expect(cleanRes.participantConflicts).toHaveLength(0);
    expect(cleanRes.globalOverlaps).toHaveLength(0);
  });

  it("classifies disjoint-participant overlaps as globalOverlaps instead of conflicts", () => {
    const recA = {
      id: "rec-a",
      title: "Rec A",
      participantIds: ["u1"],
      confirmedStartAt: d("2026-12-15", "10:00"),
      confirmedEndAt: d("2026-12-15", "10:15"),
      beforeBufferMinutes: 0,
      afterBufferMinutes: 15,
    };

    const res = findBookingConflicts(
      {
        id: "rec-b",
        participantIds: ["u2"],
        confirmedStartAt: d("2026-12-15", "10:10"),
        confirmedEndAt: d("2026-12-15", "10:25"),
        beforeBufferMinutes: 0,
        afterBufferMinutes: 15,
      },
      [recA],
    );

    expect(res.participantConflicts).toHaveLength(0);
    expect(res.globalOverlaps).toHaveLength(1);
    expect(res.globalOverlaps[0].recordingId).toBe("rec-a");
  });

  it("computes symmetric global overlap pairs", () => {
    const pairs = computeGlobalOverlapPairs([
      {
        id: "a",
        title: "A",
        participantIds: ["u1"],
        confirmedStartAt: d("2026-12-15", "10:00"),
        confirmedEndAt: d("2026-12-15", "10:15"),
        beforeBufferMinutes: 0,
        afterBufferMinutes: 15,
      },
      {
        id: "b",
        title: "B",
        participantIds: ["u2"],
        confirmedStartAt: d("2026-12-15", "10:20"),
        confirmedEndAt: d("2026-12-15", "10:35"),
        beforeBufferMinutes: 0,
        afterBufferMinutes: 15,
      },
      {
        id: "c",
        title: "C",
        participantIds: ["u3"],
        confirmedStartAt: d("2026-12-15", "11:00"),
        confirmedEndAt: d("2026-12-15", "11:15"),
        beforeBufferMinutes: 0,
        afterBufferMinutes: 15,
      },
    ]);

    expect(pairs["a"]).toEqual([{ recordingId: "b", title: "B" }]);
    expect(pairs["b"]).toEqual([{ recordingId: "a", title: "A" }]);
    expect(pairs["c"]).toEqual([]);
  });
});

describe("findAvailabilityEditWarnings", () => {
  const confirmedRec = {
    id: "rec-1",
    title: "Confirmed Session",
    confirmedStartAt: d("2026-12-15", "10:00"),
    confirmedEndAt: d("2026-12-15", "10:15"),
    beforeBufferMinutes: 0,
    afterBufferMinutes: 15, // buffered 10:00-10:30
  };

  it("warns when shrinking availability uncovers a confirmed recording", () => {
    const warnings = findAvailabilityEditWarnings({
      beforeAvailabilities: [
        { startMs: d("2026-12-15", "09:00").getTime(), endMs: d("2026-12-15", "12:00").getTime() },
      ],
      afterAvailabilities: [
        { startMs: d("2026-12-15", "10:30").getTime(), endMs: d("2026-12-15", "12:00").getTime() },
      ],
      affectedRange: {
        startMs: d("2026-12-15", "09:00").getTime(),
        endMs: d("2026-12-15", "12:00").getTime(),
      },
      futureConfirmedRecordings: [confirmedRec],
    });

    expect(warnings.map((w) => w.id)).toEqual(["rec-1"]);
  });

  it("does not warn when the confirmed recording remains covered after edit", () => {
    const warnings = findAvailabilityEditWarnings({
      beforeAvailabilities: [
        { startMs: d("2026-12-15", "09:00").getTime(), endMs: d("2026-12-15", "12:00").getTime() },
      ],
      afterAvailabilities: [
        { startMs: d("2026-12-15", "10:00").getTime(), endMs: d("2026-12-15", "11:00").getTime() },
      ],
      affectedRange: {
        startMs: d("2026-12-15", "09:00").getTime(),
        endMs: d("2026-12-15", "12:00").getTime(),
      },
      futureConfirmedRecordings: [confirmedRec],
    });

    expect(warnings).toEqual([]);
  });

  it("does not warn for an unrelated day even if another confirmed recording was already uncovered", () => {
    const warnings = findAvailabilityEditWarnings({
      beforeAvailabilities: [
        { startMs: d("2026-12-16", "09:00").getTime(), endMs: d("2026-12-16", "12:00").getTime() },
      ],
      afterAvailabilities: [],
      affectedRange: {
        startMs: d("2026-12-16", "09:00").getTime(),
        endMs: d("2026-12-16", "12:00").getTime(),
      },
      futureConfirmedRecordings: [confirmedRec], // on 2026-12-15
    });

    expect(warnings).toEqual([]);
  });
});
