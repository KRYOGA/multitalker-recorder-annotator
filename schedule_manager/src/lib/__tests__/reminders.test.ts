import { describe, expect, it } from "vitest";
import { getDueReminderTypes } from "../reminders";

const baseStart = new Date("2026-12-15T01:00:00.000Z"); // 10:00 JST

describe("getDueReminderTypes", () => {
  it("triggers REMINDER_24H inside the 23h..24h window and avoids duplicates", () => {
    const at23h50mBefore = new Date(baseStart.getTime() - (23 * 60 + 50) * 60_000);
    expect(
      getDueReminderTypes({
        confirmedStartAt: baseStart,
        now: at23h50mBefore,
        sentTypesForTargetStart: [],
      }),
    ).toEqual(["REMINDER_24H"]);

    expect(
      getDueReminderTypes({
        confirmedStartAt: baseStart,
        now: at23h50mBefore,
        sentTypesForTargetStart: ["REMINDER_24H"],
      }),
    ).toEqual([]);
  });

  it("triggers REMINDER_1H inside the 0..1h window", () => {
    const at45mBefore = new Date(baseStart.getTime() - 45 * 60_000);
    expect(
      getDueReminderTypes({
        confirmedStartAt: baseStart,
        now: at45mBefore,
        sentTypesForTargetStart: ["REMINDER_24H"],
      }),
    ).toEqual(["REMINDER_1H"]);
  });

  it("does not trigger REMINDER_24H if booking is 3h ahead", () => {
    const at3hBefore = new Date(baseStart.getTime() - 3 * 60 * 60_000);
    expect(
      getDueReminderTypes({
        confirmedStartAt: baseStart,
        now: at3hBefore,
        sentTypesForTargetStart: [],
      }),
    ).toEqual([]);
  });

  it("returns empty when the recording has already started or passed", () => {
    expect(
      getDueReminderTypes({
        confirmedStartAt: baseStart,
        now: baseStart,
        sentTypesForTargetStart: [],
      }),
    ).toEqual([]);

    expect(
      getDueReminderTypes({
        confirmedStartAt: baseStart,
        now: new Date(baseStart.getTime() + 10 * 60_000),
        sentTypesForTargetStart: [],
      }),
    ).toEqual([]);
  });
});
