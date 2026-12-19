export type ReminderNotificationType = "REMINDER_24H" | "REMINDER_1H";

const HOUR_MS = 60 * 60 * 1000;

/**
 * Determines which reminder notifications (24h / 1h) are due for a confirmed recording.
 * - `REMINDER_24H`: due when `23h < timeUntilStart <= 24h` and not yet sent for this `confirmedStartAt`
 * - `REMINDER_1H`: due when `0 < timeUntilStart <= 1h` and not yet sent for this `confirmedStartAt`
 */
export function getDueReminderTypes(params: {
  confirmedStartAt: Date;
  now?: Date;
  sentTypesForTargetStart: Iterable<string>;
}): ReminderNotificationType[] {
  const { confirmedStartAt, now = new Date(), sentTypesForTargetStart } = params;
  const diffMs = confirmedStartAt.getTime() - now.getTime();
  if (diffMs <= 0) {
    return [];
  }

  const sent = new Set(sentTypesForTargetStart);
  const due: ReminderNotificationType[] = [];

  if (diffMs <= 24 * HOUR_MS && diffMs > 23 * HOUR_MS && !sent.has("REMINDER_24H")) {
    due.push("REMINDER_24H");
  }

  if (diffMs <= 1 * HOUR_MS && diffMs > 0 && !sent.has("REMINDER_1H")) {
    due.push("REMINDER_1H");
  }

  return due;
}
