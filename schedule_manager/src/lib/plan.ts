import type { Prisma } from "@prisma/client";
import {
  clipToAvailabilityHours,
  utcToJstDateStr,
  jstDateEndExclusiveToUtc,
} from "./jst";
import {
  extractCandidates,
  mergeIntervals,
  type TimeInterval,
} from "./scheduling";

export const LEAD = 12 * 3600000;
const REST = 5 * 60000;
const LENGTH = 20 * 60000;
export const day = (ms: number) => utcToJstDateStr(new Date(ms));
export const SESSIONS_PER_TEAM = 12;

// Session numbers are stored at creation so deleting a draft never renumbers
// the others; new sessions take the smallest free numbers.
export function nextSessionNumbers(used: (number | null)[], count: number) {
  const taken = new Set(used);
  const free: number[] = [];
  for (let n = 1; n <= SESSIONS_PER_TEAM && free.length < count; n++)
    if (!taken.has(n)) free.push(n);
  return free.length === count ? free : null;
}

type Job = {
  id: string;
  durationMinutes: number;
  searchStartDate: Date | null;
  searchEndDate: Date | null;
  participants: { userId: string }[];
};
export type Event = { start: number; end: number; ids: string[] };
export type Slot = Event & { supervisors: string[]; date: string };
export type Context = {
  start: number;
  end: number;
  free: Record<string, TimeInterval[]>;
  admins: string[];
  fixed: Event[];
  completed: Set<string>;
};

export async function loadContext(
  tx: Prisma.TransactionClient,
  exclude?: string,
): Promise<Context> {
  const [project, users, confirmed, attempts] = await Promise.all([
    tx.project.findUnique({ where: { id: 1 } }),
    tx.user.findMany({
      select: {
        id: true,
        role: true,
        availabilities: { select: { startAt: true, endAt: true } },
      },
    }),
    tx.recording.findMany({
      where: {
        status: "CONFIRMED",
        id: exclude ? { not: exclude } : undefined,
      },
      select: {
        confirmedStartAt: true,
        confirmedEndAt: true,
        participants: { select: { userId: true } },
      },
    }),
    tx.attempt.findMany({
      select: {
        recordingId: true,
        success: true,
        startAt: true,
        endAt: true,
        speakerIds: true,
      },
    }),
  ]);
  const free: Context["free"] = {};
  for (const u of users)
    // Rows saved before the 09:00-22:00 rule are trimmed, so nothing is
    // proposed outside those hours.
    free[u.id] = mergeIntervals(
      clipToAvailabilityHours(
        u.availabilities.map((a) => ({ startMs: +a.startAt, endMs: +a.endAt })),
      ),
    );
  const fixed = confirmed.flatMap((r) =>
    r.confirmedStartAt && r.confirmedEndAt
      ? [
          {
            start: +r.confirmedStartAt,
            end: +r.confirmedEndAt,
            ids: r.participants.map((p) => p.userId),
          },
        ]
      : [],
  );
  // Success remains on the calendar. Only failed attempts need an extra occupied interval.
  for (const a of attempts)
    if (!a.success)
      fixed.push({ start: +a.startAt, end: +a.endAt, ids: a.speakerIds });
  return {
    start: project?.startAt.getTime() ?? Infinity,
    end: project?.endExclusive.getTime() ?? 0,
    free,
    admins: users.filter((u) => u.role === "ADMIN").map((u) => u.id),
    fixed,
    completed: new Set(
      attempts.filter((a) => a.success).map((a) => a.recordingId),
    ),
  };
}

// Greedily cover the interval with the longest available shift at each handover.
export function coverage(
  ctx: Context,
  ids: string[],
  start: number,
  end: number,
) {
  const chosen: string[] = [];
  while (start < end) {
    let next = start,
      best = "";
    for (const id of ctx.admins) {
      if (ids.includes(id)) continue;
      for (const a of ctx.free[id] ?? [])
        if (a.startMs <= start && a.endMs > next) {
          next = a.endMs;
          best = id;
        }
    }
    if (!best) return [];
    chosen.push(best);
    start = next;
  }
  return chosen;
}

export function dayCounts(events: Event[]) {
  const counts = new Map<string, number>();
  for (const e of events) {
    const date = day(e.start);
    for (const id of e.ids) {
      const key = date + id;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

export function options(ctx: Context, job: Job, min: number, only?: number) {
  const ids = job.participants.map((p) => p.userId);
  const empty = { commonWindows: [], candidates: [] };
  if (
    ids.length !== 4 ||
    job.durationMinutes !== 20 ||
    ctx.completed.has(job.id)
  )
    return empty;
  const adminWindows = mergeIntervals(
    ctx.admins
      .filter((id) => !ids.includes(id))
      .flatMap((id) => ctx.free[id] ?? []),
  );
  const blocked = ctx.fixed.map((e) => ({
    startMs: e.start - REST,
    endMs: e.end + REST,
  }));
  const result = extractCandidates({
    participantIds: [...ids, "@supervisor"],
    availabilitiesByUser: { ...ctx.free, "@supervisor": adminWindows },
    confirmedBlocksByUser: { "@supervisor": blocked },
    durationMinutes: 20,
    beforeBufferMinutes: 0,
    afterBufferMinutes: 0,
    minStartMs: Math.max(min, only ?? 0),
    searchWindow: {
      startMs: Math.max(ctx.start, job.searchStartDate?.getTime() ?? 0),
      endMs: Math.min(
        ctx.end,
        only === undefined ? Infinity : only + LENGTH,
        job.searchEndDate
          ? +jstDateEndExclusiveToUtc(utcToJstDateStr(job.searchEndDate))
          : Infinity,
      ),
    },
  });
  const counts = dayCounts(ctx.fixed);
  result.candidates = result.candidates.filter((c) => {
    const date = day(c.recordingStartMs);
    return ids.every((id) => (counts.get(date + id) ?? 0) < 6);
  });
  return result;
}

export type Choice = Slot & { id: string };
type State = {
  picks: Choice[];
  counts: Map<string, number>;
  visits: number;
  wait: number;
  end: number;
};
function compare(a: State, b: State) {
  return (
    b.picks.length - a.picks.length ||
    a.visits - b.visits ||
    a.end - b.end ||
    a.wait - b.wait
  );
}

// Search multiple team orders. Equivalent sessions of the same team share a candidate list.
export function propose(
  groups: { jobs: string[]; slots: Slot[] }[],
  fixed: Event[],
) {
  const initial: State = {
    picks: [],
    counts: dayCounts(fixed),
    visits: 0,
    wait: 0,
    end: 0,
  };
  const byDate = groups.map((g) => {
    const dates = new Map<string, Slot[]>();
    for (const slot of g.slots) {
      if (!dates.has(slot.date)) dates.set(slot.date, []);
      dates.get(slot.date)!.push(slot);
    }
    return [...dates.values()].sort((a, b) => a[0].start - b[0].start);
  });
  let frontier = [{ state: initial, used: groups.map(() => 0) }];
  let best = initial;
  while (frontier.length) {
    const next: typeof frontier = [];
    for (const { state, used } of frontier) {
      groups.forEach(({ jobs }, i) => {
        const id = jobs[used[i]];
        if (!id) return;
        // Keep the earliest day, a denser day, and days that save a visit.
        let fewest = Infinity,
          capacity = 0;
        for (const slots of byDate[i]) {
          if (slots[slots.length - 1].start < state.end + REST) continue;
          const slot = slots.find((s) => s.start >= state.end + REST);
          if (!slot) continue;
          const keys = slot.ids.map((uid) => slot.date + uid);
          if (keys.some((k) => (state.counts.get(k) ?? 0) >= 6)) continue;
          const extra = keys.filter((k) => !state.counts.has(k)).length;
          const available = Math.min(
            6,
            Math.floor(
              (slots[slots.length - 1].start - slot.start) / (LENGTH + REST),
            ) + 1,
          );
          if (extra >= fewest && available <= capacity) continue;
          fewest = Math.min(fewest, extra);
          capacity = Math.max(capacity, available);
          const counts = new Map(state.counts);
          for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
          const last = state.picks.at(-1);
          const candidate = {
            picks: [...state.picks, { ...slot, id }],
            counts,
            visits: state.visits + extra,
            wait:
              state.wait +
              (last?.date === slot.date ? slot.start - state.end - REST : 0),
            end: slot.end,
          };
          const updated = [...used];
          updated[i]++;
          next.push({ state: candidate, used: updated });
          if (compare(candidate, best) < 0) best = candidate;
          if (capacity === 6 && (fewest === 0 || !fixed.length)) break;
        }
      });
    }
    // Preserve early-finishing alternatives as well as low-travel ones.
    next.sort((a, b) => compare(a.state, b.state));
    const unique = new Map<string, (typeof next)[number]>();
    for (const item of next) {
      // Picks are chronological, so only the last date's per-speaker counts
      // still affect later picks. States differing in them are not merged.
      const date = item.state.picks.at(-1)?.date ?? "";
      const key =
        item.used.join(",") +
        ":" +
        item.state.end +
        ":" +
        date +
        ":" +
        [...item.state.counts]
          .filter(([k]) => k.startsWith(date))
          .sort()
          .join(";");
      if (!unique.has(key)) unique.set(key, item);
    }
    const ranked = [...unique.values()];
    frontier = [
      ...new Set([
        ...ranked.slice(0, 24),
        ...ranked.sort((a, b) => a.state.end - b.state.end).slice(0, 16),
      ]),
    ];
  }
  return best.picks;
}
