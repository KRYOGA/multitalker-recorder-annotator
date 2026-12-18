import { it, expect, vi, afterEach } from "vitest";
import { GET } from "@/app/api/recorder/sessions/route";
import { POST } from "@/app/api/recorder/sessions/[id]/result/route";

afterEach(() => { vi.unstubAllEnvs(); });
it("denies missing or invalid service credentials before querying the DB", async () => {
  for (const token of ["", "x".repeat(32)]) {
    vi.stubEnv("RECORDER_API_TOKEN", token);
    const req = new Request("http://localhost", { headers: { Authorization: "Bearer " + "y".repeat(32) } });
    expect((await GET(req)).status).toBe(401);
    expect((await POST(req, { params: Promise.resolve({ id: "r" }) })).status).toBe(401);
  }
});
it("rejects invalid dates and results", async () => {
  const token = "t".repeat(32);
  vi.stubEnv("RECORDER_API_TOKEN", token);
  const headers = { Authorization: "Bearer " + token };
  expect((await GET(new Request("http://localhost/?date=2026-02-30", { headers }))).status).toBe(400);
  expect((await POST(new Request("http://localhost/", { headers, method: "POST", body: "{}" }),
    { params: Promise.resolve({ id: "r" }) })).status).toBe(400);
});
