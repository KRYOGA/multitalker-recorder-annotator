import { describe, expect, it } from "vitest";
import {
  addJstDays,
  formatJstDateLabel,
  getJstWeekDates,
  getJstMonthDates,
  jstMonthStart,
  isTenMinuteTick,
  jstDateEndExclusiveToUtc,
  jstDateStartToUtc,
  jstDateTimeToUtc,
  utcToJstDateStr,
  utcToJstParts,
  utcToJstTimeStr,
} from "../jst";

describe("jst helpers", () => {
  it("converts JST date/time to UTC and back accurately across midnight", () => {
    // 2026-12-15 00:30 JST == 2026-12-14 15:30 UTC
    const utc = jstDateTimeToUtc("2026-12-15", "00:30");
    expect(utc.toISOString()).toBe("2026-12-14T15:30:00.000Z");
    expect(utcToJstDateStr(utc)).toBe("2026-12-15");
    expect(utcToJstTimeStr(utc)).toBe("00:30");
    expect(utcToJstParts(utc)).toMatchObject({
      year: 2026,
      month: 12,
      day: 15,
      hour: 0,
      minute: 30,
      dayOfWeek: 2, // Tuesday
    });
  });

  it("handles 24:00 JST as next day 00:00 JST", () => {
    const end = jstDateTimeToUtc("2026-12-15", "24:00");
    expect(end.getTime()).toBe(jstDateEndExclusiveToUtc("2026-12-15").getTime());
    expect(end.getTime()).toBe(jstDateStartToUtc("2026-12-16").getTime());
  });

  it("adds JST days and formats labels", () => {
    expect(addJstDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(formatJstDateLabel("2026-12-15")).toBe("12/15 (火)");
  });

  it("computes Monday-Sunday week dates in JST", () => {
    // 2026-12-13 is Sunday -> week is 2026-12-07 (Mon) .. 2026-12-13 (Sun)
    const week = getJstWeekDates("2026-12-13");
    expect(week).toHaveLength(7);
    expect(week[0]).toBe("2026-12-07");
    expect(week[6]).toBe("2026-12-13");
  });

  it("validates 10-minute ticks", () => {
    expect(isTenMinuteTick(jstDateTimeToUtc("2026-12-15", "10:20"))).toBe(true);
    expect(isTenMinuteTick(new Date("2026-12-15T01:25:00.000Z"))).toBe(false);
    expect(isTenMinuteTick(new Date("2026-12-15T01:20:10.000Z"))).toBe(false);
  });
});

describe("JST month navigation", () => {
  it("moves from a long month to February without skipping days", () => {
    expect(jstMonthStart("2027-01-31", 1)).toBe("2027-02-01");
    expect(getJstMonthDates("2027-02-01")).toHaveLength(28);
    const leap = getJstMonthDates("2028-02-15");
    expect(leap).toHaveLength(29);
    expect(leap[0]).toBe("2028-02-01");
    expect(leap[28]).toBe("2028-02-29");
  });

  it("crosses year boundaries in either direction", () => {
    expect(jstMonthStart("2026-12-31", 1)).toBe("2027-01-01");
    expect(jstMonthStart("2027-01-01", -1)).toBe("2026-12-01");
    expect(getJstMonthDates("2026-12-31")[30]).toBe("2026-12-31");
  });
});
