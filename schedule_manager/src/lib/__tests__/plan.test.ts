import { describe, it, expect } from "vitest";
import {
  coverage,
  day,
  nextSessionNumbers,
  options,
  propose,
  type Context,
} from "../plan";
import { jstDateTimeToUtc } from "../jst";
const t = +jstDateTimeToUtc("2026-12-20", "10:00");
const m = 60000;
const ids = ["A", "B", "C", "D"];
const job = {
  id: "test",
  participants: ids.map((userId) => ({ userId })),
  durationMinutes: 20,
  searchStartDate: null,
  searchEndDate: null,
};
function context(): Context {
  const free = Object.fromEntries(
    [...ids, "X", "Y"].map((uid) => [
      uid,
      [{ startMs: t, endMs: t + 150 * m }],
    ]),
  );
  return {
    start: t,
    end: t + 150 * m,
    free,
    admins: ["A", "X"],
    fixed: [],
    completed: new Set(),
  };
}
function slot(start: number) {
  return {
    start,
    end: start + 20 * m,
    ids,
    date: day(start),
    supervisors: ["X"],
  };
}
describe("Recording plan", () => {
  it("requires a separate supervisor and accepts a handover without a gap", () => {
    const ctx = context();
    ctx.admins = ["A"];
    expect(options(ctx, job, t).candidates).toHaveLength(0);
    ctx.admins.push("X", "Y");
    ctx.free.X[0].endMs = t + 10 * m;
    ctx.free.Y[0].startMs = t + 10 * m;
    expect(coverage(ctx, ids, t, t + 20 * m)).toEqual(["X", "Y"]);
    expect(options(ctx, job, t, t).candidates).toHaveLength(1);
    ctx.free.Y[0].startMs++;
    expect(options(ctx, job, t, t).candidates).toHaveLength(0);
  });
  it("reserves five minutes even between unrelated teams", () => {
    const ctx = context();
    ctx.fixed = [{ ...slot(t), ids: ["other"] }];
    expect(options(ctx, job, t).candidates[0].recordingStartMs).toBe(
      t + 25 * m,
    );
    expect(options(ctx, job, t, t + 20 * m).candidates).toHaveLength(0);
  });
  it("keeps failed attempts in the budget and blocks completed jobs", () => {
    const ctx = context();
    ctx.fixed = Array.from({ length: 6 }, (_, i) => ({
      ...slot(t - (i + 1) * 25 * m),
      ids: ["D"],
    }));
    expect(options(ctx, job, t).candidates).toHaveLength(0);
    ctx.fixed.pop();
    expect(options(ctx, job, t, t).candidates).toHaveLength(1);
    ctx.completed.add(job.id);
    expect(options(ctx, job, t).candidates).toHaveLength(0);
  });
  it("limits proposals to six per speaker per JST day", () => {
    const slots = Array.from({ length: 8 }, (_, i) => slot(t + i * 25 * m));
    expect(
      propose(
        [
          { jobs: ids, slots },
          { jobs: ["1", "2", "3", "4"], slots },
        ],
        [],
      ),
    ).toHaveLength(6);
  });
  it("leaves the only slot for a constrained second team", () => {
    const picks = propose(
      [
        { jobs: ["A"], slots: [slot(t), slot(t + 25 * m)] },
        { jobs: ["B"], slots: [slot(t)] },
      ],
      [],
    );
    expect(picks.map((p) => p.id)).toEqual(["B", "A"]);
  });
  it("prefers a single visit on a later day to two separate visits", () => {
    const tomorrow = t + 86400000;
    const picks = propose(
      [
        {
          jobs: ["1", "2"],
          slots: [slot(t), slot(tomorrow), slot(tomorrow + 25 * m)],
        },
      ],
      [],
    );
    expect(picks.map((p) => p.start)).toEqual([tomorrow, tomorrow + 25 * m]);
  });
  it("keeps states whose remaining daily speaker budgets differ", () => {
    // ABCD fits on day 1 or day 2; six ABEF sessions fill speaker A's day 2.
    const day2 = t + 86400000;
    const team = (start: number, members: string) => ({
      ...slot(start),
      ids: [...members],
    });
    const picks = propose(
      [
        {
          jobs: ["abcd"],
          slots: [
            team(t, "ABCD"),
            ...Array.from({ length: 7 }, (_, i) =>
              team(day2 + i * 5 * m, "ABCD"),
            ),
          ],
        },
        {
          jobs: Array.from({ length: 6 }, (_, i) => "abef" + i),
          slots: Array.from({ length: 27 }, (_, i) =>
            team(day2 + 60 * m + i * 5 * m, "ABEF"),
          ),
        },
      ],
      [],
    );
    expect(picks).toHaveLength(7);
    expect(picks.find((p) => p.id === "abcd")?.start).toBe(t);
  });
  it("moves a flexible team to a later day to save joint speaker visits", () => {
    const day2 = t + 86400000;
    const picks = propose(
      [
        {
          jobs: ["abcd"],
          slots: [slot(t), slot(day2)].map((s) => ({ ...s, ids: [..."ABCD"] })),
        },
        {
          jobs: ["abef"],
          slots: [{ ...slot(day2 + 60 * m), ids: [..."ABEF"] }],
        },
      ],
      [],
    );
    // Both on day 2: A, B, C, D, E, F each come once (6 speaker-days, not 8).
    expect(picks.map((p) => p.start)).toEqual([day2, day2 + 60 * m]);
  });
  it("uses exact lead and project boundaries", () => {
    const ctx = context();
    ctx.end = t + 20 * m;
    expect(options(ctx, job, t).candidates).toHaveLength(1);
    expect(options(ctx, job, t + 1).candidates).toHaveLength(0);
  });
});

it("fits the 84-session project into fourteen six-session days without double booking", () => {
  const teams = ["ABCD", "ABEF", "ACEG", "ADFG", "BCFG", "BDEG", "CDEF"];
  const groups = teams.map((team) => ({
    jobs: Array.from({ length: 12 }, (_, i) => team + i),
    slots: Array.from({ length: 14 * 26 }, (_, i) => ({
      ...slot(t + Math.floor(i / 26) * 86400000 + (i % 26) * 5 * m),
      ids: [...team],
    })),
  }));
  const result = propose(groups, []);
  expect(new Set(result.map((r) => r.id)).size).toBe(84);
  expect(
    result.every((r, i) => !i || result[i - 1].end + 5 * m <= r.start),
  ).toBe(true);
});
it("keeps session numbers stable when a draft is deleted", () => {
  // #3 was deleted: the others keep their numbers and the gap is reused.
  const used = [1, 2, 4, 5, 6, 7];
  expect(nextSessionNumbers(used, 1)).toEqual([3]);
  expect(nextSessionNumbers(used, 3)).toEqual([3, 8, 9]);
  expect(nextSessionNumbers([], 2)).toEqual([1, 2]);
  expect(nextSessionNumbers([null, 1], 1)).toEqual([2]);
  // A team never goes past 12 sessions.
  const eleven = Array.from({ length: 11 }, (_, i) => i + 1);
  expect(nextSessionNumbers(eleven, 1)).toEqual([12]);
  expect(nextSessionNumbers(eleven, 2)).toBeNull();
});
