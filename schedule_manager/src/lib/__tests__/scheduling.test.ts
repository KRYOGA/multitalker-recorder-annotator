import { describe, expect, it } from "vitest";
import { jstDateEndExclusiveToUtc, jstDateStartToUtc, jstDateTimeToUtc } from "../jst";
import {
  extractCandidates,
  intersectIntervalLists,
  mergeIntervals,
  subtractIntervals,
} from "../scheduling";

const t = (dateStr: string, timeStr: string) =>
  jstDateTimeToUtc(dateStr, timeStr).getTime();

describe("interval utilities", () => {
  it("merges overlapping and adjacent intervals", () => {
    const merged = mergeIntervals([
      { startMs: t("2026-12-15", "13:00"), endMs: t("2026-12-15", "15:00") },
      { startMs: t("2026-12-15", "10:00"), endMs: t("2026-12-15", "12:00") },
      { startMs: t("2026-12-15", "12:00"), endMs: t("2026-12-15", "13:30") },
    ]);
    expect(merged).toEqual([
      { startMs: t("2026-12-15", "10:00"), endMs: t("2026-12-15", "15:00") },
    ]);
  });

  it("subtracts blocked intervals accurately", () => {
    const base = [{ startMs: t("2026-12-15", "09:00"), endMs: t("2026-12-15", "18:00") }];
    const blocked = [
      { startMs: t("2026-12-15", "10:00"), endMs: t("2026-12-15", "11:30") },
      { startMs: t("2026-12-15", "14:00"), endMs: t("2026-12-15", "15:00") },
    ];
    expect(subtractIntervals(base, blocked)).toEqual([
      { startMs: t("2026-12-15", "09:00"), endMs: t("2026-12-15", "10:00") },
      { startMs: t("2026-12-15", "11:30"), endMs: t("2026-12-15", "14:00") },
      { startMs: t("2026-12-15", "15:00"), endMs: t("2026-12-15", "18:00") },
    ]);
  });

  it("intersects multiple interval lists", () => {
    const a = [
      { startMs: t("2026-12-15", "09:00"), endMs: t("2026-12-15", "12:00") },
      { startMs: t("2026-12-15", "14:00"), endMs: t("2026-12-15", "18:00") },
    ];
    const b = [{ startMs: t("2026-12-15", "10:30"), endMs: t("2026-12-15", "15:30") }];
    const c = [{ startMs: t("2026-12-15", "11:00"), endMs: t("2026-12-15", "16:00") }];

    expect(intersectIntervalLists([a, b, c])).toEqual([
      { startMs: t("2026-12-15", "11:00"), endMs: t("2026-12-15", "12:00") },
      { startMs: t("2026-12-15", "14:00"), endMs: t("2026-12-15", "15:30") },
    ]);
  });
});

describe("extractCandidates", () => {
  it("requires continuous availability covering before + duration + after buffers", () => {
    // 60m duration + 15m before + 15m after = 90m total
    const result = extractCandidates({
      participantIds: ["u1", "u2"],
      availabilitiesByUser: {
        u1: [{ startMs: t("2026-12-15", "10:00"), endMs: t("2026-12-15", "11:30") }],
        u2: [{ startMs: t("2026-12-15", "10:00"), endMs: t("2026-12-15", "12:00") }],
      },
      confirmedBlocksByUser: {},
      durationMinutes: 60,
      beforeBufferMinutes: 15,
      afterBufferMinutes: 15,
      minStartMs: t("2026-12-15", "00:00"),
    });

    expect(result.commonWindows).toEqual([
      { startMs: t("2026-12-15", "10:00"), endMs: t("2026-12-15", "11:30") },
    ]);
    expect(result.candidates).toEqual([
      {
        blockStartMs: t("2026-12-15", "10:00"),
        recordingStartMs: t("2026-12-15", "10:15"),
        recordingEndMs: t("2026-12-15", "11:15"),
        blockEndMs: t("2026-12-15", "11:30"),
      },
    ]);
  });

  it("slides candidates in 5-minute increments", () => {
    // 30m duration + 10m before + 10m after = 50m total in 70m window (10:00..11:10) -> 5 slots
    const result = extractCandidates({
      participantIds: ["u1"],
      availabilitiesByUser: {
        u1: [{ startMs: t("2026-12-15", "10:00"), endMs: t("2026-12-15", "11:10") }],
      },
      confirmedBlocksByUser: {},
      durationMinutes: 30,
      beforeBufferMinutes: 10,
      afterBufferMinutes: 10,
      minStartMs: t("2026-12-15", "00:00"),
    });

    expect(result.candidates.map((c) => c.blockStartMs)).toEqual([
      t("2026-12-15", "10:00"),
      t("2026-12-15", "10:05"),
      t("2026-12-15", "10:10"),
      t("2026-12-15", "10:15"),
      t("2026-12-15", "10:20"),
    ]);
  });

  it("excludes confirmed recording blocks (including buffers)", () => {
    const result = extractCandidates({
      participantIds: ["u1", "u2"],
      availabilitiesByUser: {
        u1: [{ startMs: t("2026-12-15", "09:00"), endMs: t("2026-12-15", "14:00") }],
        u2: [{ startMs: t("2026-12-15", "09:00"), endMs: t("2026-12-15", "14:00") }],
      },
      confirmedBlocksByUser: {
        u2: [{ startMs: t("2026-12-15", "10:30"), endMs: t("2026-12-15", "12:00") }],
      },
      durationMinutes: 60,
      beforeBufferMinutes: 10,
      afterBufferMinutes: 10,
      minStartMs: t("2026-12-15", "00:00"),
    });

    expect(result.commonWindows).toEqual([
      { startMs: t("2026-12-15", "09:00"), endMs: t("2026-12-15", "10:30") },
      { startMs: t("2026-12-15", "12:00"), endMs: t("2026-12-15", "14:00") },
    ]);
    expect(result.candidates.every((c) => c.blockEndMs <= t("2026-12-15", "10:30") || c.blockStartMs >= t("2026-12-15", "12:00"))).toBe(true);
  });

  it("restricts candidates to searchWindow and minStartMs", () => {
    const result = extractCandidates({
      participantIds: ["u1"],
      availabilitiesByUser: {
        u1: [
          { startMs: t("2026-12-14", "10:00"), endMs: t("2026-12-14", "12:00") },
          { startMs: t("2026-12-15", "10:00"), endMs: t("2026-12-15", "12:00") },
          { startMs: t("2026-12-16", "10:00"), endMs: t("2026-12-16", "12:00") },
        ],
      },
      confirmedBlocksByUser: {},
      durationMinutes: 60,
      beforeBufferMinutes: 0,
      afterBufferMinutes: 0,
      searchWindow: {
        startMs: jstDateStartToUtc("2026-12-15").getTime(),
        endMs: jstDateEndExclusiveToUtc("2026-12-15").getTime(),
      },
      minStartMs: t("2026-12-15", "10:30"),
    });

    expect(result.commonWindows).toEqual([
      { startMs: t("2026-12-15", "10:30"), endMs: t("2026-12-15", "12:00") },
    ]);
    expect(result.candidates[0].blockStartMs).toBe(t("2026-12-15", "10:30"));
  });

  it("returns empty when any participant has no availability or participant list is empty", () => {
    expect(
      extractCandidates({
        participantIds: [],
        availabilitiesByUser: {},
        confirmedBlocksByUser: {},
        durationMinutes: 60,
        beforeBufferMinutes: 10,
        afterBufferMinutes: 10,
      }),
    ).toEqual({ commonWindows: [], candidates: [] });

    expect(
      extractCandidates({
        participantIds: ["u1", "u2"],
        availabilitiesByUser: {
          u1: [{ startMs: t("2026-12-15", "10:00"), endMs: t("2026-12-15", "12:00") }],
        },
        confirmedBlocksByUser: {},
        durationMinutes: 60,
        beforeBufferMinutes: 10,
        afterBufferMinutes: 10,
        minStartMs: t("2026-12-15", "00:00"),
      }),
    ).toEqual({ commonWindows: [], candidates: [] });
  });
});
