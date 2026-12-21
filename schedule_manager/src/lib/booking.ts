import { mergeIntervals, TimeInterval } from "./scheduling";

export interface ConfirmedRecordingEntry {
  id: string;
  title: string;
  participantIds: string[];
  confirmedStartAt: Date;
  confirmedEndAt: Date;
  beforeBufferMinutes: number;
  afterBufferMinutes: number;
}

export interface BookingTarget {
  id: string;
  participantIds: string[];
  confirmedStartAt: Date;
  confirmedEndAt: Date;
  beforeBufferMinutes: number;
  afterBufferMinutes: number;
}

export interface ParticipantConflict {
  recordingId: string;
  title: string;
  conflictingUserIds: string[];
  confirmedStartAt: Date;
  confirmedEndAt: Date;
  beforeBufferMinutes: number;
  afterBufferMinutes: number;
}

export interface GlobalOverlapRef {
  recordingId: string;
  title: string;
  confirmedStartAt: Date;
  confirmedEndAt: Date;
  beforeBufferMinutes: number;
  afterBufferMinutes: number;
}

export function getBufferedInterval(
  startAt: Date,
  endAt: Date,
  beforeBufferMinutes: number,
  afterBufferMinutes: number,
): TimeInterval {
  return {
    startMs: startAt.getTime() - beforeBufferMinutes * 60_000,
    endMs: endAt.getTime() + afterBufferMinutes * 60_000,
  };
}

/**
 * Half-open interval overlap check: touching boundaries (`a.endMs === b.startMs`) do NOT overlap.
 */
export function intervalsOverlap(a: TimeInterval, b: TimeInterval): boolean {
  return a.startMs < b.endMs && b.startMs < a.endMs;
}

/**
 * Classifies overlaps between a target booking and other confirmed recordings into:
 * - `participantConflicts`: overlapping recordings sharing >= 1 participant (strictly forbidden)
 * - `globalOverlaps`: overlapping recordings sharing 0 participants (allowed, warned in admin UI)
 */
export function findBookingConflicts(
  target: BookingTarget,
  otherConfirmedRecordings: ConfirmedRecordingEntry[],
): {
  participantConflicts: ParticipantConflict[];
  globalOverlaps: GlobalOverlapRef[];
} {
  const targetBlock = getBufferedInterval(
    target.confirmedStartAt,
    target.confirmedEndAt,
    target.beforeBufferMinutes,
    target.afterBufferMinutes,
  );
  const targetUserSet = new Set(target.participantIds);

  const participantConflicts: ParticipantConflict[] = [];
  const globalOverlaps: GlobalOverlapRef[] = [];

  for (const other of otherConfirmedRecordings) {
    if (other.id === target.id) continue;

    const otherBlock = getBufferedInterval(
      other.confirmedStartAt,
      other.confirmedEndAt,
      other.beforeBufferMinutes,
      other.afterBufferMinutes,
    );

    if (!intervalsOverlap(targetBlock, otherBlock)) {
      continue;
    }

    const conflictingUserIds = other.participantIds.filter((uid) =>
      targetUserSet.has(uid),
    );

    if (conflictingUserIds.length > 0) {
      participantConflicts.push({
        recordingId: other.id,
        title: other.title,
        conflictingUserIds,
        confirmedStartAt: other.confirmedStartAt,
        confirmedEndAt: other.confirmedEndAt,
        beforeBufferMinutes: other.beforeBufferMinutes,
        afterBufferMinutes: other.afterBufferMinutes,
      });
    } else {
      globalOverlaps.push({
        recordingId: other.id,
        title: other.title,
        confirmedStartAt: other.confirmedStartAt,
        confirmedEndAt: other.confirmedEndAt,
        beforeBufferMinutes: other.beforeBufferMinutes,
        afterBufferMinutes: other.afterBufferMinutes,
      });
    }
  }

  return { participantConflicts, globalOverlaps };
}

/**
 * Maps each confirmed recording ID to all other confirmed recordings whose buffered
 * intervals overlap with it.
 */
export function computeGlobalOverlapPairs(
  confirmedRecordings: ConfirmedRecordingEntry[],
): Record<string, { recordingId: string; title: string }[]> {
  const map: Record<string, { recordingId: string; title: string }[]> = {};
  for (const rec of confirmedRecordings) {
    map[rec.id] = [];
  }

  for (let i = 0; i < confirmedRecordings.length; i++) {
    const a = confirmedRecordings[i];
    const aBlock = getBufferedInterval(
      a.confirmedStartAt,
      a.confirmedEndAt,
      a.beforeBufferMinutes,
      a.afterBufferMinutes,
    );

    for (let j = i + 1; j < confirmedRecordings.length; j++) {
      const b = confirmedRecordings[j];
      const bBlock = getBufferedInterval(
        b.confirmedStartAt,
        b.confirmedEndAt,
        b.beforeBufferMinutes,
        b.afterBufferMinutes,
      );

      if (intervalsOverlap(aBlock, bBlock)) {
        map[a.id].push({ recordingId: b.id, title: b.title });
        map[b.id].push({ recordingId: a.id, title: a.title });
      }
    }
  }

  return map;
}

/**
 * Returns every confirmed recording whose buffered interval is NOT fully covered
 * by a single merged availability interval.
 */
export function findUncoveredConfirmedRecordings<
  T extends {
    id: string;
    confirmedStartAt: Date;
    confirmedEndAt: Date;
    beforeBufferMinutes: number;
    afterBufferMinutes: number;
  },
>(availabilities: TimeInterval[], confirmedRecordings: T[]): T[] {
  const merged = mergeIntervals(availabilities);

  return confirmedRecordings.filter((rec) => {
    const block = getBufferedInterval(
      rec.confirmedStartAt,
      rec.confirmedEndAt,
      rec.beforeBufferMinutes,
      rec.afterBufferMinutes,
    );
    const isCovered = merged.some(
      (avail) => avail.startMs <= block.startMs && avail.endMs >= block.endMs,
    );
    return !isCovered;
  });
}

/**
 * Returns future confirmed recordings that should trigger a warning after a user
 * edits or deletes an availability slot: every recording that is uncovered after
 * the edit AND either (a) was covered before or (b) overlapped the edited slot.
 */
export function findAvailabilityEditWarnings<
  T extends {
    id: string;
    confirmedStartAt: Date;
    confirmedEndAt: Date;
    beforeBufferMinutes: number;
    afterBufferMinutes: number;
  },
>(params: {
  beforeAvailabilities: TimeInterval[];
  afterAvailabilities: TimeInterval[];
  affectedRange: TimeInterval;
  futureConfirmedRecordings: T[];
}): T[] {
  const {
    beforeAvailabilities,
    afterAvailabilities,
    affectedRange,
    futureConfirmedRecordings,
  } = params;

  const uncoveredBeforeIds = new Set(
    findUncoveredConfirmedRecordings(
      beforeAvailabilities,
      futureConfirmedRecordings,
    ).map((r) => r.id),
  );

  const uncoveredAfter = findUncoveredConfirmedRecordings(
    afterAvailabilities,
    futureConfirmedRecordings,
  );

  return uncoveredAfter.filter((rec) => {
    const wasCoveredBefore = !uncoveredBeforeIds.has(rec.id);
    if (wasCoveredBefore) return true;

    const block = getBufferedInterval(
      rec.confirmedStartAt,
      rec.confirmedEndAt,
      rec.beforeBufferMinutes,
      rec.afterBufferMinutes,
    );
    return intervalsOverlap(block, affectedRange);
  });
}
