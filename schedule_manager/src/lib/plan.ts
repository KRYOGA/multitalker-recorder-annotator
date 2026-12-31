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
type Score = { n: number; visits: number; wait: number; end: number };
type State = Score & {
  pick?: Choice;
  prev?: State;
  counts: Map<string, number>;
  used: number[];
};
type Child = Score & { parent: State; group: number; slot: Slot; id: string };
function compare(a: Score, b: Score) {
  return b.n - a.n || a.visits - b.visits || a.end - b.end || a.wait - b.wait;
}
const byEnd = (a: Score, b: Score) => a.end - b.end || compare(a, b);

// Search multiple team orders. Equivalent sessions of the same team share a candidate list.
// Every feasible date of a team's next session is expanded: whether a later
// date saves joint speaker visits depends on the teams scheduled after it.
export function propose(
  groups: { jobs: string[]; slots: Slot[] }[],
  fixed: Event[],
) {
  const initial: State = {
    n: 0,
    counts: dayCounts(fixed),
    visits: 0,
    wait: 0,
    end: 0,
    used: groups.map(() => 0),
  };
  const byDate = groups.map((g) => {
    const dates = new Map<string, Slot[]>();
    for (const slot of g.slots) {
      if (!dates.has(slot.date)) dates.set(slot.date, []);
      dates.get(slot.date)!.push(slot);
    }
    return [...dates.values()]
      .map((slots) => slots.sort((a, b) => a.start - b.start))
      .sort((a, b) => a[0].start - b[0].start);
  });
  const speakers = [
    ...new Set(groups.flatMap((g) => g.slots.flatMap((s) => s.ids))),
  ];
  // Picks are chronological, so only the last date's per-speaker counts still
  // affect later picks: states are merged only when those counts also match.
  const key = (c: Child) => {
    const used = [...c.parent.used];
    used[c.group]++;
    const date = c.slot.date;
    return (
      used.join(",") +
      ":" +
      c.end +
      ":" +
      date +
      ":" +
      speakers
        .map(
          (u) => (c.parent.counts.get(date + u) ?? 0) + +c.slot.ids.includes(u),
        )
        .join(",")
    );
  };
  const build = (c: Child): State => {
    const counts = new Map(c.parent.counts);
    for (const uid of c.slot.ids) {
      const k = c.slot.date + uid;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    const used = [...c.parent.used];
    used[c.group]++;
    const { n, visits, wait, end } = c;
    return {
      n,
      visits,
      wait,
      end,
      counts,
      used,
      pick: { ...c.slot, id: c.id },
      prev: c.parent,
    };
  };
  let frontier = [initial];
  let best: Child | undefined;
  while (frontier.length) {
    const next: Child[] = [];
    for (const state of frontier) {
      groups.forEach(({ jobs }, i) => {
        const id = jobs[state.used[i]];
        if (!id) return;
        const from = state.end + REST;
        for (const slots of byDate[i]) {
          if (slots[slots.length - 1].start < from) continue;
          let lo = 0,
            hi = slots.length - 1;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (slots[mid].start >= from) hi = mid;
            else lo = mid + 1;
          }
          const slot = slots[lo];
          let extra = 0,
            full = false;
          for (const uid of slot.ids) {
            const count = state.counts.get(slot.date + uid);
            if (count === undefined) extra++;
            else if (count >= 6) full = true;
          }
          if (full) continue;
          const child: Child = {
            parent: state,
            group: i,
            slot,
            id,
            n: state.n + 1,
            visits: state.visits + extra,
            wait:
              state.wait +
              (state.pick?.date === slot.date ? slot.start - from : 0),
            end: slot.end,
          };
          next.push(child);
          if (!best || compare(child, best) < 0) best = child;
        }
      });
    }
    // Preserve early-finishing alternatives as well as low-travel ones.
    const seen = new Set<string>();
    const pick = (sorted: Child[], limit: number) => {
      const chosen: Child[] = [];
      for (const c of sorted) {
        if (chosen.length >= limit) break;
        const k = key(c);
        if (seen.has(k)) continue;
        seen.add(k);
        chosen.push(c);
      }
      return chosen;
    };
    const ranked = pick(next.sort(compare), 24);
    frontier = [...ranked, ...pick(next.sort(byEnd), 16)].map(build);
  }
  const picks: Choice[] = [];
  for (let node = best && build(best); node?.pick; node = node.prev)
    picks.unshift(node.pick);
  return picks;
}
