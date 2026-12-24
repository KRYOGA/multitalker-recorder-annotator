import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/health/route";
import { prisma } from "@/lib/prisma";

vi.mock("@/lib/prisma", () => ({ prisma: { $queryRaw: vi.fn() } }));

beforeEach(() => {
  for (const name of ["AUTH_SECRET", "AUTH_GOOGLE_ID", "AUTH_GOOGLE_SECRET", "ADMIN_EMAILS"])
    vi.stubEnv(name, "test");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it("reports readiness only after a fresh DB and PENDING migration check", async () => {
  vi.mocked(prisma.$queryRaw)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ hasPendingEnum: true, defaultIsPending: true }])
    .mockRejectedValueOnce(new Error("private"));
  const up = await GET();
  expect(up.status).toBe(200);
  expect(up.headers.get("cache-control")).toBe("no-store");
  expect(await up.json()).toEqual({ status: "ok" });
  const down = await GET();
  expect(down.status).toBe(503);
  expect(await down.json()).toEqual({ status: "unavailable" });
});

it("returns 503 when UserRole enum or User.role default is missing PENDING", async () => {
  vi.mocked(prisma.$queryRaw)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ hasPendingEnum: true, defaultIsPending: false }]);
  const missingDefault = await GET();
  expect(missingDefault.status).toBe(503);

  vi.mocked(prisma.$queryRaw)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ hasPendingEnum: false, defaultIsPending: true }]);
  const missingEnum = await GET();
  expect(missingEnum.status).toBe(503);
});

it("rejects incomplete OAuth configuration", async () => {
  vi.stubEnv("AUTH_GOOGLE_SECRET", " ");
  expect((await GET()).status).toBe(503);
  expect(prisma.$queryRaw).not.toHaveBeenCalled();
});
