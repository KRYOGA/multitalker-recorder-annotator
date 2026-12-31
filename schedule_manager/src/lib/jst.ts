export const JST_TIMEZONE = "Asia/Tokyo";
export const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const WEEKDAY_JA = ["日", "月", "火", "水", "木", "金", "土"] as const;

export interface JstParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  dayOfWeek: number;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function parseDateStr(dateStr: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) {
    throw new Error(`Invalid JST date string: ${dateStr}`);
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

function parseTimeStr(timeStr: string): { hour: number; minute: number } {
  const match = /^(\d{2}):(\d{2})$/.exec(timeStr);
  if (!match) {
    throw new Error(`Invalid JST time string: ${timeStr}`);
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 24 || minute < 0 || minute > 59 || (hour === 24 && minute !== 0)) {
    throw new Error(`Out-of-range JST time string: ${timeStr}`);
  }
  return { hour, minute };
}

/**
 * Converts a JST wall-clock date (`YYYY-MM-DD`) and time (`HH:mm`, including `24:00`)
 * to a UTC `Date` without relying on the host system timezone.
 */
export function jstDateTimeToUtc(dateStr: string, timeStr: string): Date {
  const { year, month, day } = parseDateStr(dateStr);
  const { hour, minute } = parseTimeStr(timeStr);
  const utcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0) - JST_OFFSET_MS;
  return new Date(utcMs);
}

/**
 * Returns the UTC `Date` representing `00:00:00+09:00` of the given JST date.
 */
export function jstDateStartToUtc(dateStr: string): Date {
  return jstDateTimeToUtc(dateStr, "00:00");
}

/**
 * Returns the UTC `Date` representing `00:00:00+09:00` of the day AFTER the given JST date.
 */
export function jstDateEndExclusiveToUtc(dateStr: string): Date {
  return new Date(jstDateStartToUtc(dateStr).getTime() + DAY_MS);
}

/**
 * Extracts JST calendar parts from a UTC `Date`.
 */
export function utcToJstParts(date: Date): JstParts {
  const jst = new Date(date.getTime() + JST_OFFSET_MS);
  return {
    year: jst.getUTCFullYear(),
    month: jst.getUTCMonth() + 1,
    day: jst.getUTCDate(),
    hour: jst.getUTCHours(),
    minute: jst.getUTCMinutes(),
    dayOfWeek: jst.getUTCDay(),
  };
}

export function utcToJstDateStr(date: Date): string {
  const { year, month, day } = utcToJstParts(date);
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function utcToJstTimeStr(date: Date): string {
  const { hour, minute } = utcToJstParts(date);
  return `${pad2(hour)}:${pad2(minute)}`;
}

/**
 * Formats an interval end timestamp on a specific JST day, showing `24:00` when
 * the end aligns with the next JST midnight.
 */
export function utcToJstEndTimeOnDate(endDate: Date, dateStr: string): string {
  const nextMidnight = jstDateEndExclusiveToUtc(dateStr).getTime();
  if (endDate.getTime() === nextMidnight) {
    return "24:00";
  }
  return utcToJstTimeStr(endDate);
}

export function getJstTodayStr(now: Date = new Date()): string {
  return utcToJstDateStr(now);
}

export function addJstDays(dateStr: string, days: number): string {
  const start = jstDateStartToUtc(dateStr);
  return utcToJstDateStr(new Date(start.getTime() + days * DAY_MS));
}

export function jstMonthStart(dateStr: string, offset = 0): string {
  const { year, month } = parseDateStr(dateStr);
  const first = new Date(Date.UTC(year, month - 1 + offset, 1));
  return first.toISOString().slice(0, 10);
}

export function getJstMonthDates(dateStr: string): string[] {
  const first = jstMonthStart(dateStr);
  const last = addJstDays(jstMonthStart(dateStr, 1), -1);
  return Array.from({ length: Number(last.slice(-2)) }, (_, i) => addJstDays(first, i));
}

/**
 * Returns the 7 JST `YYYY-MM-DD` dates (Monday through Sunday) for the week containing `anchorDateStr`.
 */
export function getJstWeekDates(anchorDateStr: string): string[] {
  const anchorUtc = jstDateStartToUtc(anchorDateStr);
  const { dayOfWeek } = utcToJstParts(anchorUtc);
  // Convert Sunday (0) -> 6, Monday (1) -> 0, ... Saturday (6) -> 5
  const offsetFromMonday = (dayOfWeek + 6) % 7;
  const mondayStr = addJstDays(anchorDateStr, -offsetFromMonday);
  return Array.from({ length: 7 }, (_, i) => addJstDays(mondayStr, i));
}

// Availability can only be registered between 09:00 and 22:00 JST on one day:
// no late-night or overnight recordings.
export const AVAILABILITY_START_TIME = "09:00";
export const AVAILABILITY_END_TIME = "22:00";

export function isWithinAvailabilityHours(start: Date, end: Date): boolean {
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return false;
  const day = utcToJstDateStr(start);
  return (
    start.getTime() >= jstDateTimeToUtc(day, AVAILABILITY_START_TIME).getTime() &&
    end.getTime() <= jstDateTimeToUtc(day, AVAILABILITY_END_TIME).getTime()
  );
}

// Trim intervals to the hours above, splitting any that span several days.
export function clipToAvailabilityHours<T extends { startMs: number; endMs: number }>(
  intervals: T[],
): { startMs: number; endMs: number }[] {
  const out: { startMs: number; endMs: number }[] = [];
  for (const { startMs, endMs } of intervals) {
    let day = utcToJstDateStr(new Date(startMs));
    const lastDay = utcToJstDateStr(new Date(endMs));
    for (;;) {
      const from = Math.max(startMs, jstDateTimeToUtc(day, AVAILABILITY_START_TIME).getTime());
      const to = Math.min(endMs, jstDateTimeToUtc(day, AVAILABILITY_END_TIME).getTime());
      if (from < to) out.push({ startMs: from, endMs: to });
      if (day >= lastDay) break;
      day = addJstDays(day, 1);
    }
  }
  return out;
}

export function isTenMinuteTick(date: Date): boolean {
  if (Number.isNaN(date.getTime())) return false;
  const ms = date.getTime();
  return ms % (10 * 60 * 1000) === 0;
}

export function formatJstDateLabel(dateStr: string): string {
  const { month, day, dayOfWeek } = utcToJstParts(jstDateStartToUtc(dateStr));
  return `${month}/${day} (${WEEKDAY_JA[dayOfWeek]})`;
}

export function formatJstFullDateLabel(dateStr: string): string {
  const { year, month, day, dayOfWeek } = utcToJstParts(jstDateStartToUtc(dateStr));
  return `${year}年${month}月${day}日 (${WEEKDAY_JA[dayOfWeek]})`;
}

export function formatMinutesAsDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}分`;
  if (m === 0) return `${h}時間`;
  return `${h}時間${m}分`;
}
