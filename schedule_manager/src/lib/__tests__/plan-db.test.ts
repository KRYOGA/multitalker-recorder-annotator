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
import { POST as assign } from "@/app/api/admin/assignments/route";
import { DELETE as unassign } from "@/app/api/admin/assignments/[id]/route";
import { GET as listAssignments } from "@/app/api/annotator/assignments/route";
import { POST as reportProgress } from "@/app/api/annotator/assignments/[id]/progress/route";
import { GET as listUsers } from "@/app/api/annotator/users/route";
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
const disposable =
  db.hostname === "localhost" &&
  /^recording_test_[0-9]+$/.test(db.searchParams.get("schema") ?? "");
it.skipIf(!disposable)(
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

// Tests in one file run in order; this one creates its own rows, so it does not
// depend on the test above.
it.skipIf(!disposable)(
  "assigns annotators under the annotator's rules and takes progress counts only",
  async () => {
    const key = "k".repeat(32);
    vi.stubEnv("ANNOTATOR_API_TOKEN", key);
    vi.stubEnv("RECORDER_API_TOKEN", "r".repeat(32));
    const headers = { Authorization: "Bearer " + key };
    try {
      const roles = {
        S1: "PARTICIPANT", S2: "PARTICIPANT", S3: "ANNOTATOR", S4: "PARTICIPANT",
        N1: "ANNOTATOR", N2: "ADMIN", P1: "PARTICIPANT",
      } as const;
      for (const [id, role] of Object.entries(roles))
        await prisma.user.create({ data: { id, email: id + "@example.test", name: "Name " + id, role } });
      await prisma.user.upsert({ where: { id: "X" }, update: {}, create: { id: "X", email: "X@example.test", role: "ADMIN" } });
      const speakers = ["S1", "S2", "S3", "S4"];
      const start = jstDateTimeToUtc("2099-02-01", "10:00");
      const end = new Date(+start + 20 * 60000);
      await prisma.recording.create({
        data: {
          id: "rec", title: "Annotated", durationMinutes: 20, createdById: "X",
          status: "CONFIRMED", confirmedStartAt: start, confirmedEndAt: end,
          participants: { create: speakers.map((userId) => ({ userId })) },
          attempts: { create: { startAt: start, endAt: end, speakerIds: speakers, success: true, memo: "" } },
        },
      });
      const give = (userId: string, role: string) =>
        assign(body({ recordingId: "rec", userId, role, dueAt: "2099-03-01T00:00:00+09:00" }));

      // S3 is an annotator but spoke in this session; P1 lacks the role.
      expect((await give("S3", "PRIMARY")).status).toBe(409);
      expect((await give("P1", "PRIMARY")).status).toBe(409);
      const primary = await give("N1", "PRIMARY");
      expect(primary.status).toBe(201);
      const primaryId = (await primary.json()).assignment.id;
      expect((await give("N2", "PRIMARY")).status).toBe(409); // role taken
      expect((await give("N1", "SECOND")).status).toBe(409); // must differ from PRIMARY
      expect((await give("N2", "SECOND")).status).toBe(201);

      const list = async () => {
        expect((await listAssignments(new Request("http://localhost/"))).status).toBe(401);
        const res = await listAssignments(new Request("http://localhost/", { headers }));
        expect(res.status).toBe(200);
        return (await res.json()).assignments;
      };
      const first = await list();
      expect(first).toHaveLength(2);
      expect(first[0]).toEqual({
        id: primaryId, sessionId: "rec", userId: "N1", role: "PRIMARY",
        status: "ASSIGNED", dueAt: "2099-02-28T15:00:00.000Z",
      });

      const users = await listUsers(new Request("http://localhost/?ids=N1,N2,missing", { headers }));
      expect((await users.json()).users).toEqual(
        expect.arrayContaining([{ id: "N1", name: "Name N1" }, { id: "N2", name: "Name N2" }]),
      );

      const send = (id: string, payload: object) =>
        reportProgress(
          new Request("http://localhost/", { method: "POST", headers, body: JSON.stringify(payload) }),
          { params: Promise.resolve({ id }) },
        );
      const report = { status: "IN_PROGRESS", segments: 40, done: 12, minutes: 30.5, rev: 3 };
      expect((await send(primaryId, report)).status).toBe(200);
      expect((await send(primaryId, { ...report, done: 1, rev: 2 })).status).toBe(200); // late retry
      expect((await send(primaryId, { ...report, text: "transcript" })).status).toBe(400);
      expect((await send("missing", report)).status).toBe(404);
      const stored = await prisma.annotationAssignment.findUniqueOrThrow({ where: { id: primaryId } });
      expect(stored).toMatchObject({ status: "IN_PROGRESS", segments: 40, done: 12, minutes: 30.5, rev: 3 });

      expect((await unassign(body({}), { params: Promise.resolve({ id: primaryId }) })).status).toBe(200);
      expect((await list()).find((a: { id: string }) => a.id === primaryId).status).toBe("CANCELLED");
      expect((await send(primaryId, report)).status).toBe(409);
      // The role is free again once cancelled.
      expect((await give("N1", "PRIMARY")).status).toBe(201);
    } finally {
      vi.unstubAllEnvs();
    }
  },
);
