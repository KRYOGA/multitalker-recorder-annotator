import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { switchPreviewMode, clearParticipantView } from "@/app/preview-actions";
import { getSessionUser, requireAdmin, requireApiAdmin, PARTICIPANT_VIEW_COOKIE } from "../auth-helpers";

const { auth, jar } = vi.hoisted(() => ({
  auth: vi.fn(),
  jar: new Map<string, string>(),
}));
vi.mock("@/auth", () => ({ auth }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => ({ value: jar.get(name) }),
    set: (name: string, value: string) => jar.set(name, value),
  }),
}));

function switchTo(mode: string) {
  const data = new FormData();
  data.set("mode", mode);
  return switchPreviewMode(data);
}

beforeEach(() => {
  vi.stubEnv("VERCEL_ENV", "preview");
  auth.mockResolvedValue({ user: { id: "one", role: "ADMIN" } });
});
afterEach(() => {
  vi.unstubAllEnvs();
  jar.clear();
});

it("switches repeatedly without changing the signed-in user or granting admin access in participant view", async () => {
  for (let i = 0; i < 2; i++) {
    await switchTo("participant");
    expect(await getSessionUser()).toMatchObject({ id: "one", role: "PARTICIPANT", previewMode: "participant" });
    expect((await requireApiAdmin()).errorResponse?.status).toBe(403);
    await expect(requireAdmin()).rejects.toThrow("NEXT_REDIRECT");
    await switchTo("admin");
    expect(await requireAdmin()).toMatchObject({ id: "one", role: "ADMIN", previewMode: "admin" });
  }
});

it("ignores another account's preference and clears the preference at sign-out", async () => {
  await switchTo("participant");
  auth.mockResolvedValue({ user: { id: "two", role: "ADMIN" } });
  expect((await getSessionUser())?.role).toBe("ADMIN");
  await clearParticipantView();
  expect(jar.get(PARTICIPANT_VIEW_COOKIE)).toBeFalsy();
});

it("does not expose the switch to participants or unauthenticated requests", async () => {
  await switchTo("participant");
  auth.mockResolvedValue({ user: { id: "one", role: "PARTICIPANT" } });
  await switchTo("admin");
  expect((await getSessionUser())?.previewMode).toBeUndefined();
  expect((await requireApiAdmin()).errorResponse?.status).toBe(403);
  auth.mockResolvedValue(null);
  await switchTo("admin");
  expect((await requireApiAdmin()).errorResponse?.status).toBe(401);
});

it("ignores preview cookies and switching requests in production", async () => {
  vi.stubEnv("VERCEL_ENV", "production");
  await switchTo("participant");
  expect(jar.size).toBe(0);
  jar.set(PARTICIPANT_VIEW_COOKIE, "one");
  expect((await requireAdmin()).previewMode).toBeUndefined();
});
