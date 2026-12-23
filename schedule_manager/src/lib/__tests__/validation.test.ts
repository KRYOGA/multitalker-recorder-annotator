import { describe, expect, it } from "vitest";
import { clipToAvailabilityHours, jstDateTimeToUtc } from "../jst";
import {
  availabilityPayloadSchema,
  createUserSchema,
  recordingPayloadSchema,
  teamPayloadSchema,
  updateUserRoleSchema,
} from "../validation";

describe("availabilityPayloadSchema", () => {
  it("rejects 10 minutes and accepts 20", () => {
    const start = jstDateTimeToUtc("2026-12-15", "10:00").toISOString();
    const end10 = jstDateTimeToUtc("2026-12-15", "10:10").toISOString();
    const end20 = jstDateTimeToUtc("2026-12-15", "10:20").toISOString();

    const r10 = availabilityPayloadSchema.safeParse({
      startAt: start,
      endAt: end10,
    });
    const r20 = availabilityPayloadSchema.safeParse({
      startAt: start,
      endAt: end20,
    });

    expect(r10.success).toBe(false);
    expect(r20.success).toBe(true);
    if (!r10.success) {
      expect(r10.error.issues[0]?.message).toBe(
        "参加可能日時は20分以上で登録してください。",
      );
    }
  });

  it("accepts 30-minute and 90-minute spans on 10-minute ticks", () => {
    const start = jstDateTimeToUtc("2026-12-15", "10:00").toISOString();
    const end30 = jstDateTimeToUtc("2026-12-15", "10:30").toISOString();
    const end90 = jstDateTimeToUtc("2026-12-15", "11:30").toISOString();

    expect(
      availabilityPayloadSchema.safeParse({ startAt: start, endAt: end30 })
        .success,
    ).toBe(true);
    expect(
      availabilityPayloadSchema.safeParse({ startAt: start, endAt: end90 })
        .success,
    ).toBe(true);
  });

  it("still enforces 10-minute ticks", () => {
    const start = jstDateTimeToUtc("2026-12-15", "10:05").toISOString();
    const end = jstDateTimeToUtc("2026-12-15", "10:35").toISOString();

    expect(
      availabilityPayloadSchema.safeParse({ startAt: start, endAt: end })
        .success,
    ).toBe(false);
  });

  it("only accepts 09:00-22:00 on a single day", () => {
    const ok = (d1: string, t1: string, d2: string, t2: string) =>
      availabilityPayloadSchema.safeParse({
        startAt: jstDateTimeToUtc(d1, t1).toISOString(),
        endAt: jstDateTimeToUtc(d2, t2).toISOString(),
      }).success;
    expect(ok("2026-12-15", "09:00", "2026-12-15", "22:00")).toBe(true);
    expect(ok("2026-12-15", "08:50", "2026-12-15", "10:00")).toBe(false);
    expect(ok("2026-12-15", "21:00", "2026-12-15", "22:10")).toBe(false);
    expect(ok("2026-12-15", "22:00", "2026-12-15", "23:00")).toBe(false);
    expect(ok("2026-12-15", "21:00", "2026-12-16", "10:00")).toBe(false);
    expect(ok("2026-12-15", "09:00", "2026-12-16", "22:00")).toBe(false);
  });
});

describe("clipToAvailabilityHours", () => {
  it("trims rows saved before the rule and splits multi-day ones", () => {
    const at = (d: string, t: string) => +jstDateTimeToUtc(d, t);
    expect(
      clipToAvailabilityHours([
        { startMs: at("2026-12-15", "08:00"), endMs: at("2026-12-16", "23:00") },
        { startMs: at("2026-12-17", "22:30"), endMs: at("2026-12-18", "08:00") },
      ]),
    ).toEqual([
      { startMs: at("2026-12-15", "09:00"), endMs: at("2026-12-15", "22:00") },
      { startMs: at("2026-12-16", "09:00"), endMs: at("2026-12-16", "22:00") },
    ]);
  });
});

describe("recordingPayloadSchema", () => {
  it("requires a four-person team and a 20 minute session", () => {
    const res = recordingPayloadSchema.safeParse({
      title: "Session 1",
      teamId: "team-1",
      participantIds: ["u1", "u2", "u3", "u4"],
      durationMinutes: 20,
      beforeBufferMinutes: 0,
      afterBufferMinutes: 0,
    });
    expect(res.success).toBe(true);
  });

  it("rejects non-5-minute multiples for durationMinutes", () => {
    const res = recordingPayloadSchema.safeParse({
      title: "Session 1",
      teamId: "team-1",
      participantIds: ["u1", "u2", "u3", "u4"],
      durationMinutes: 12,
      beforeBufferMinutes: 0,
      afterBufferMinutes: 0,
    });
    expect(res.success).toBe(false);
  });

  it("supports teamId and sessionCount within 1..12", () => {
    const ok = recordingPayloadSchema.safeParse({
      title: "Team A",
      participantIds: ["u1", "u2", "u3", "u4"],
      durationMinutes: 20,
      beforeBufferMinutes: 0,
      afterBufferMinutes: 0,
      teamId: "team-1",
      sessionCount: 4,
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.teamId).toBe("team-1");
      expect(ok.data.sessionCount).toBe(4);
    }

    const tooMany = recordingPayloadSchema.safeParse({
      title: "Team A",
      teamId: "team-1",
      participantIds: ["u1", "u2", "u3", "u4"],
      durationMinutes: 20,
      beforeBufferMinutes: 0,
      afterBufferMinutes: 0,
      sessionCount: 25,
    });
    expect(tooMany.success).toBe(false);
  });
});

describe("teamPayloadSchema", () => {
  it("normalizes invited emails and validates team payload", () => {
    const res = teamPayloadSchema.safeParse({
      name: "Team A",
      color: "emerald",
      memberIds: ["u1", "u1"],
      inviteMembers: [{ email: "  Alice.Test@Gmail.com ", name: "Alice" }],
    });
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.memberIds).toEqual(["u1"]);
      expect(res.data.inviteMembers[0].email).toBe("alice.test@gmail.com");
    }
  });

  it("rejects invalid invited email addresses", () => {
    const res = teamPayloadSchema.safeParse({
      name: "Team A",
      inviteMembers: [{ email: "not-an-email" }],
    });
    expect(res.success).toBe(false);
  });
});

describe("updateUserRoleSchema and createUserSchema", () => {
  it("accepts PENDING, PARTICIPANT, and ADMIN roles", () => {
    for (const role of ["PENDING", "PARTICIPANT", "ADMIN"]) {
      expect(updateUserRoleSchema.safeParse({ role }).success).toBe(true);
    }
    expect(updateUserRoleSchema.safeParse({ role: "UNKNOWN" }).success).toBe(
      false,
    );
  });

  it("normalizes email and defaults role to PARTICIPANT when pre-registering", () => {
    const res = createUserSchema.safeParse({
      email: "  New.User@Example.COM ",
      name: "  山田 太郎  ",
    });
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data).toEqual({
        email: "new.user@example.com",
        name: "山田 太郎",
        role: "PARTICIPANT",
      });
    }
  });

  it("rejects invalid email and accepts PENDING/ADMIN on pre-registration", () => {
    expect(createUserSchema.safeParse({ email: "bad-email" }).success).toBe(
      false,
    );
    expect(
      createUserSchema.safeParse({ email: "a@example.com", role: "PENDING" })
        .success,
    ).toBe(true);
    expect(
      createUserSchema.safeParse({ email: "a@example.com", role: "ADMIN" })
        .success,
    ).toBe(true);
  });
});
