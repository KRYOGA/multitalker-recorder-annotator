import { it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import { prisma } from "../prisma";
import { POST as create } from "@/app/api/recordings/route";
import {
  POST as book,
  DELETE as cancel,
} from "@/app/api/recordings/[id]/booking/route";
import { DELETE as remove } from "@/app/api/recordings/[id]/route";
import { GET as listSessions } from "@/app/api/recorder/sessions/route";
import { POST as submitResult } from "@/app/api/recorder/sessions/[id]/result/route";
import { POST as manage } from "@/app/api/admin/plan/route";
import { PATCH as setRole } from "@/app/api/admin/users/[id]/role/route";
import { getRecordingDetailWithCandidates } from "../recording-service";
import { jstDateTimeToUtc } from "../jst";

vi.mock("@/lib/auth-helpers", () => ({
  requireApiAdmin: async () => ({ user: { id: "X", role: "ADMIN" } }),
}));
vi.mock("@/auth", () => ({ isEnvAdminEmail: () => false }));
function body(payload: object) {
  return new NextRequest("http://localhost/api", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

// Run only in a freshly migrated, disposable localhost schema.
const db = new URL(process.env.DATABASE_URL ?? "postgresql://localhost/db");
it.skipIf(
  db.hostname !== "localhost" ||
    !/^recording_test_[0-9]+$/.test(db.searchParams.get("schema") ?? ""),
)(
  "books, retries and completes a session without exposing its topic",
  async () => {
    expect(await prisma.user.count()).toBe(0);
    const speakers = ["A", "B", "C", "D"];
    const start = jstDateTimeToUtc("2099-01-10", "10:00");
    const at = (minutes: number) =>
      new Date(+start + minutes * 60000).toISOString();
    for (const id of [...speakers, "X"]) {
      await prisma.user.create({
        data: {
          id,
          email: id + "@example.test",
          role: id === "X" ? "ADMIN" : "PARTICIPANT",
          availabilities: { create: { startAt: start, endAt: at(180) } },
        },
      });
    }
    await prisma.team.create({
      data: {
        id: "team",
        name: "Team",
        members: { create: speakers.map((userId) => ({ userId })) },
      },
    });
    expect(
      (
        await manage(
          body({
            action: "project",
            name: "Project",
            start: "2099-01-10",
            end: "2099-01-10",
          }),
        )
      ).status,
    ).toBe(200);
    const response = await create(
      body({
        title: "Session",
        teamId: "team",
        participantIds: speakers,
        durationMinutes: 20,
        beforeBufferMinutes: 0,
        afterBufferMinutes: 0,
        sessionCount: 3,
      }),
    );
    expect(response.status).toBe(201);
    const { ids } = await response.json();
    const id = ids[0],
      ctx = { params: Promise.resolve({ id }) };
    // Deleting draft #2 keeps #3 as #3, and the next session reuses #2.
    expect(
      (await remove(body({}), { params: Promise.resolve({ id: ids[1] }) }))
        .status,
    ).toBe(200);
    const numberOf = async (rid: string) =>
      (await prisma.recording.findUniqueOrThrow({ where: { id: rid } }))
        .sessionNumber;
    expect(await numberOf(ids[2])).toBe(3);
    const refill = await create(
      body({
        title: "Session",
        teamId: "team",
        participantIds: speakers,
        durationMinutes: 20,
        beforeBufferMinutes: 0,
        afterBufferMinutes: 0,
      }),
    );
    expect(refill.status).toBe(201);
    expect(await numberOf((await refill.json()).id)).toBe(2);
    expect(
      (
        await manage(
          body({
            action: "topic",
            id,
            title: "Private topic",
            description: "for admins",
          }),
        )
      ).status,
    ).toBe(200);
    expect(
      JSON.stringify(await getRecordingDetailWithCandidates(id)),
    ).not.toContain("Private topic");
    expect((await book(body({ startAt: at(0) }), ctx)).status).toBe(200);
    // Two admins saw revision 1. The first move succeeds; the second screen
    // still shows CONFIRMED but an old revision, so it cannot overwrite it.
    const move = (minutes: number, expectedSequence: number) =>
      book(
        body({
          startAt: at(minutes),
          expectedStatus: "CONFIRMED",
          expectedSequence,
        }),
        ctx,
      );
    expect((await move(5, 1)).status).toBe(200);
    const stale = await move(10, 1);
    expect(stale.status).toBe(409);
    expect((await stale.json()).error).toBe(
      "別の管理者が日程を変更済みです。画面を更新してください。",
    );
    expect(
      (
        await cancel(
          new NextRequest("http://localhost/api", {
            method: "DELETE",
            body: JSON.stringify({ expectedSequence: 1 }),
          }),
          ctx,
        )
      ).status,
    ).toBe(409);
    expect((await move(0, 2)).status).toBe(200);
    expect(
      (
        await book(body({ startAt: at(20) }), {
          params: Promise.resolve({ id: ids[2] }),
        })
      ).status,
    ).toBe(409);
    expect(
      (await book(body({ startAt: at(30), proposalOnly: true }), ctx)).status,
    ).toBe(409);
    // A stale manual form that still shows the draft cannot move the booking.
    expect(
      (
        await book(
          body({ startAt: at(30), directlyConfirmed: true, expectedStatus: "DRAFT" }),
          ctx,
        )
      ).status,
    ).toBe(409);
    const key = "x".repeat(32);
    vi.stubEnv("RECORDER_API_TOKEN", key);
    const headers = { Authorization: "Bearer " + key };
    const list = async () => {
      const res = await listSessions(new Request("http://localhost/?date=2099-01-10", { headers }));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(JSON.stringify(json)).not.toContain("Private topic");
      return json.sessions;
    };
    const send = (payload: object) => submitResult(new Request("http://localhost/", {
      method: "POST", headers, body: JSON.stringify(payload),
    }), ctx);
    const clock = vi.spyOn(Date, "now");
    try {
      const [first] = await list();
      expect(first.participants).toEqual(speakers);
      expect(first.sessionNumber).toBe(1);
      const retry = { recordingId: "take1", status: "retry", durationSeconds: 42,
        startTime: first.startTime, version: first.version };
      expect((await send(retry)).status).toBe(425);
      clock.mockReturnValue(+start + 20 * 60000);
      expect((await send(retry)).status).toBe(200);
      expect((await send(retry)).status).toBe(200);
      expect(await list()).toEqual([]);
      expect((await book(body({ startAt: at(25) }), ctx)).status).toBe(409);
      expect(
        (
          await book(
            body({ startAt: at(25), directlyConfirmed: true, expectedStatus: "DRAFT" }),
            ctx,
          )
        ).status,
      ).toBe(200);
      clock.mockReturnValue(+start + 45 * 60000);
      const [second] = await list();
      expect(second.sessionNumber).toBe(1);
      const done = { ...retry, recordingId: "take2", status: "completed",
        startTime: second.startTime, durationSeconds: 1200 };
      expect((await send(done)).status).toBe(409);
      done.version = second.version;
      const saved = await send(done);
      expect(saved.status).toBe(200);
      expect(await (await send(done)).json()).toEqual(await saved.json());
      expect((await send({ ...done, status: "retry" })).status).toBe(409);
      expect(await list()).toEqual([]);
      expect((await cancel(body({}), ctx)).status).toBe(409);
      expect(await prisma.attempt.count()).toBe(2);
      expect(
        (await getRecordingDetailWithCandidates(id))?.recording.completed,
      ).toBe(true);
      // An admin who still supervises a future booking keeps the role.
      await prisma.user.create({
        data: { id: "Y", email: "Y@example.test", role: "ADMIN" },
      });
      await prisma.recording.update({
        where: { id },
        data: { supervisorIds: ["Y"] },
      });
      const demote = () =>
        setRole(
          new NextRequest("http://localhost/api", {
            method: "PATCH",
            body: JSON.stringify({ role: "PARTICIPANT" }),
          }),
          { params: Promise.resolve({ id: "Y" }) },
        );
      expect((await demote()).status).toBe(409);
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: "Y" } })).role,
      ).toBe("ADMIN");
      await prisma.recording.update({
        where: { id },
        data: { supervisorIds: ["X"] },
      });
      expect((await demote()).status).toBe(200);
    } finally {
      clock.mockRestore();
      vi.unstubAllEnvs();
    }
  },
);
