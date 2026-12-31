import { expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { prisma } from "../prisma";
import { autoBook } from "../auto-book";
import { importThemesCsv } from "../theme-service";
import { jstDateTimeToUtc } from "../jst";
import { DELETE as cancel } from "@/app/api/recordings/[id]/booking/route";
import { POST as addSlot } from "@/app/api/availabilities/route";
import { recordResult } from "../recorder";

vi.mock("@/lib/auth-helpers", () => ({
  requireApiAdmin: async () => ({ user: { id: "admin", role: "ADMIN" } }),
  requireApiAuth: async () => ({ user: { id: "admin", role: "ADMIN" } }),
}));
const db = new URL(process.env.DATABASE_URL ?? "postgresql://localhost/db");
it.skipIf(
  db.hostname !== "localhost" ||
    !/^theme_test_[0-9]+$/.test(db.searchParams.get("schema") ?? ""),
)(
  "assigns FIFO on last availability, releases a cancellation, keeps a retake and prevents duplicate bookings",
  async () => {
    expect(await prisma.user.count()).toBe(0);
    const speakers = ["a", "b", "c", "d"];
    const start = jstDateTimeToUtc("2099-02-03", "10:00");
    const end = new Date(+start + 50 * 60000);
    for (const id of [...speakers, "admin"])
      await prisma.user.create({
        data: {
          id,
          email: id + "@example.test",
          role: id === "admin" ? "ADMIN" : "PARTICIPANT",
          availabilities:
            id === "admin"
              ? undefined
              : { create: { startAt: start, endAt: end } },
        },
      });
    await prisma.team.create({
      data: {
        name: "Team A",
        members: { create: speakers.map((userId) => ({ userId })) },
      },
    });
    await prisma.project.create({
      data: { id: 1, name: "Demo", startAt: start, endExclusive: end },
    });
    await prisma.$transaction((tx) =>
      importThemesCsv(tx, {
        csv: "team,order,title,pro,con\nA,2,Second,Y,N\nA,1,First,Yes,No\nA,3,Third,P,C",
        createdById: "admin",
      }),
    );
    expect(await autoBook()).toBe(0);
    const res = await addSlot(
      new NextRequest("http://localhost/api/availabilities", {
        method: "POST",
        body: JSON.stringify({ startAt: start, endAt: end }),
      }),
    );
    expect(res.ok).toBe(true);
    const rows = await prisma.recording.findMany({
      orderBy: { confirmedStartAt: "asc" },
      include: { topic: true },
    });
    expect(rows.map((r) => r.topic?.title)).toEqual(["First", "Second"]);
    expect(rows[0].supervisorIds).toEqual(["admin"]);
    expect(rows[0].title).not.toContain("First");
    const id = rows[0].id;
    const response = await cancel(
      new NextRequest("http://localhost/api", {
        method: "DELETE",
        body: JSON.stringify({ expectedSequence: 1 }),
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(response.status).toBe(200);
    expect(
      await prisma.pendingTheme.findFirst({ where: { position: 1 } }),
    ).toMatchObject({ title: "First", pro: "Yes", con: "No" });
    await Promise.all([autoBook(), autoBook()]);
    expect(await prisma.recording.count()).toBe(2);
    expect(
      await prisma.topic.findUnique({ where: { recordingId: id } }),
    ).toMatchObject({ title: "First" });
    const clock = vi.spyOn(Date, "now").mockReturnValue(+start + 1200000);
    try {
      const result = await prisma.$transaction((tx) =>
        recordResult(tx, {
          id,
          start: start.toISOString(),
          success: false,
          memo: "",
        }),
      );
      expect(result.ok).toBe(true);
      await autoBook();
      expect(
        await prisma.recording.findUnique({
          where: { id },
          include: { topic: true },
        }),
      ).toMatchObject({ status: "DRAFT", topic: { title: "First" } });
    } finally {
      clock.mockRestore();
    }
  },
);
