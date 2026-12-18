export interface TimeInterval {
  startMs: number;
  endMs: number;
}

export interface CandidateWindow {
  startMs: number;
  endMs: number;
}

export interface CandidateSlot {
  /** Start of the full blocked window including before-buffer (epoch ms) */
  blockStartMs: number;
  /** Start of the actual recording session (epoch ms) */
  recordingStartMs: number;
  /** End of the actual recording session (epoch ms) */
  recordingEndMs: number;
  /** End of the full blocked window including after-buffer (epoch ms) */
  blockEndMs: number;
}

export interface ExtractCandidatesParams {
  participantIds: string[];
  availabilitiesByUser: Record<string, TimeInterval[]>;
  /** Confirmed recording blocks per user, already expanded by each recording's before/after buffers */
  confirmedBlocksByUser: Record<string, TimeInterval[]>;
  durationMinutes: number;
  beforeBufferMinutes: number;
  afterBufferMinutes: number;
  searchWindow?: {
    startMs?: number;
    endMs?: number;
  };
  /** Minimum allowed blockStartMs (defaults to Date.now()) */
  minStartMs?: number;
}

export interface ExtractCandidatesResult {
  commonWindows: CandidateWindow[];
  candidates: CandidateSlot[];
}

const STEP_MS = 5 * 60 * 1000;

/**
 * Sorts and merges overlapping or adjacent intervals (`a.endMs >= b.startMs`).
 */
export function mergeIntervals(intervals: TimeInterval[]): TimeInterval[] {
  const valid = intervals
    .filter((i) => Number.isFinite(i.startMs) && Number.isFinite(i.endMs) && i.endMs > i.startMs)
    .map((i) => ({ startMs: i.startMs, endMs: i.endMs }))
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);

  if (valid.length === 0) return [];

  const merged: TimeInterval[] = [{ ...valid[0] }];
  for (let idx = 1; idx < valid.length; idx++) {
    const current = valid[idx];
    const last = merged[merged.length - 1];
    if (current.startMs <= last.endMs) {
      last.endMs = Math.max(last.endMs, current.endMs);
    } else {
      merged.push({ ...current });
    }
  }
  return merged;
}

/**
 * Subtracts all `blocked` intervals from `base` intervals.
 */
export function subtractIntervals(
  base: TimeInterval[],
  blocked: TimeInterval[],
): TimeInterval[] {
  const normalizedBase = mergeIntervals(base);
  const normalizedBlocked = mergeIntervals(blocked);

  if (normalizedBase.length === 0 || normalizedBlocked.length === 0) {
    return normalizedBase;
  }

  const result: TimeInterval[] = [];
  let bIdx = 0;

  for (const interval of normalizedBase) {
    let cursor = interval.startMs;

    while (bIdx < normalizedBlocked.length && normalizedBlocked[bIdx].endMs <= cursor) {
      bIdx++;
    }

    let j = bIdx;
    while (j < normalizedBlocked.length && normalizedBlocked[j].startMs < interval.endMs) {
      const block = normalizedBlocked[j];
      if (block.startMs > cursor) {
        result.push({
          startMs: cursor,
          endMs: Math.min(block.startMs, interval.endMs),
        });
      }
      cursor = Math.max(cursor, block.endMs);
      if (cursor >= interval.endMs) {
        break;
      }
      j++;
    }

    if (cursor < interval.endMs) {
      result.push({ startMs: cursor, endMs: interval.endMs });
    }
  }

  return result;
}

/**
 * Computes the intersection of two sorted/merged interval arrays.
 */
function intersectTwo(a: TimeInterval[], b: TimeInterval[]): TimeInterval[] {
  const result: TimeInterval[] = [];
  let i = 0;
  let j = 0;

  while (i < a.length && j < b.length) {
    const startMs = Math.max(a[i].startMs, b[j].startMs);
    const endMs = Math.min(a[i].endMs, b[j].endMs);
    if (endMs > startMs) {
      result.push({ startMs, endMs });
    }
    if (a[i].endMs < b[j].endMs) {
      i++;
    } else {
      j++;
    }
  }

  return result;
}

/**
 * Intersects multiple lists of intervals.
 */
export function intersectIntervalLists(lists: TimeInterval[][]): TimeInterval[] {
  if (lists.length === 0) return [];
  let acc = mergeIntervals(lists[0]);
  for (let i = 1; i < lists.length; i++) {
    if (acc.length === 0) return [];
    acc = intersectTwo(acc, mergeIntervals(lists[i]));
  }
  return acc;
}

function clampIntervals(
  intervals: TimeInterval[],
  minMs?: number,
  maxMs?: number,
): TimeInterval[] {
  const result: TimeInterval[] = [];
  for (const interval of intervals) {
    const startMs = minMs !== undefined ? Math.max(interval.startMs, minMs) : interval.startMs;
    const endMs = maxMs !== undefined ? Math.min(interval.endMs, maxMs) : interval.endMs;
    if (endMs > startMs) {
      result.push({ startMs, endMs });
    }
  }
  return result;
}

/**
 * Extracts common available windows and 5-minute-step candidate slots
 * for all specified participants, accounting for before/after buffers,
 * confirmed recording exclusions (with their own buffers), and optional search range.
 */
export function extractCandidates(
  params: ExtractCandidatesParams,
): ExtractCandidatesResult {
  const {
    participantIds,
    availabilitiesByUser,
    confirmedBlocksByUser,
    durationMinutes,
    beforeBufferMinutes,
    afterBufferMinutes,
    searchWindow,
    minStartMs = Date.now(),
  } = params;

  if (participantIds.length === 0 || durationMinutes <= 0) {
    return { commonWindows: [], candidates: [] };
  }

  const totalMinutes = beforeBufferMinutes + durationMinutes + afterBufferMinutes;
  const totalMs = totalMinutes * 60 * 1000;
  const beforeMs = beforeBufferMinutes * 60 * 1000;
  const durationMs = durationMinutes * 60 * 1000;

  const effectiveMinMs =
    searchWindow?.startMs !== undefined
      ? Math.max(searchWindow.startMs, minStartMs)
      : minStartMs;
  const effectiveMaxMs = searchWindow?.endMs;

  const perUserFreeLists: TimeInterval[][] = participantIds.map((userId) => {
    const rawAvail = availabilitiesByUser[userId] ?? [];
    const blocked = confirmedBlocksByUser[userId] ?? [];
    const free = subtractIntervals(rawAvail, blocked);
    return clampIntervals(free, effectiveMinMs, effectiveMaxMs);
  });

  const commonWindows = intersectIntervalLists(perUserFreeLists).filter(
    (w) => w.endMs - w.startMs >= totalMs,
  );

  const candidates: CandidateSlot[] = [];
  for (const window of commonWindows) {
    let blockStart = Math.ceil(window.startMs / STEP_MS) * STEP_MS;
    while (blockStart + totalMs <= window.endMs) {
      const recordingStartMs = blockStart + beforeMs;
      const recordingEndMs = recordingStartMs + durationMs;
      const blockEndMs = blockStart + totalMs;
      candidates.push({
        blockStartMs: blockStart,
        recordingStartMs,
        recordingEndMs,
        blockEndMs,
      });
      blockStart += STEP_MS;
    }
  }

  return { commonWindows, candidates };
}
