import { UserRole } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockAuth, mockRedirect } = vi.hoisted(() => ({
  mockAuth: vi.fn(),
  mockRedirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock("@/auth", () => ({
  auth: mockAuth,
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

import {
  getSessionUser,
  requireAdmin,
  requireApiAdmin,
  requireApiAuth,
  requireAuth,
} from "../auth-helpers";

describe("auth-helpers PENDING guards", () => {
  beforeEach(() => {
    mockAuth.mockReset();
    mockRedirect.mockClear();
  });

  it("defaults missing session role to PENDING in getSessionUser", async () => {
    mockAuth.mockResolvedValue({ user: { id: "u1", email: "a@example.com" } });
    const user = await getSessionUser();
    expect(user?.role).toBe(UserRole.PENDING);
  });

  it("redirects unauthenticated users to /login and PENDING users to /pending", async () => {
    mockAuth.mockResolvedValue(null);
    await expect(requireAuth()).rejects.toThrow("NEXT_REDIRECT:/login");

    mockAuth.mockResolvedValue({
      user: { id: "u1", role: UserRole.PENDING, email: "p@example.com" },
    });
    await expect(requireAuth()).rejects.toThrow("NEXT_REDIRECT:/pending");
    await expect(requireAdmin()).rejects.toThrow("NEXT_REDIRECT:/pending");
  });

  it("allows PARTICIPANT through requireAuth but redirects from requireAdmin", async () => {
    mockAuth.mockResolvedValue({
      user: { id: "u2", role: UserRole.PARTICIPANT, email: "u@example.com" },
    });
    const user = await requireAuth();
    expect(user.id).toBe("u2");
    await expect(requireAdmin()).rejects.toThrow("NEXT_REDIRECT:/");
  });

  it("returns 401 for unauthenticated and 403 Japanese error for PENDING in requireApiAuth", async () => {
    mockAuth.mockResolvedValue(null);
    const unauth = await requireApiAuth();
    expect(unauth.errorResponse?.status).toBe(401);

    mockAuth.mockResolvedValue({
      user: { id: "u1", role: UserRole.PENDING, email: "p@example.com" },
    });
    const pending = await requireApiAuth();
    expect(pending.errorResponse?.status).toBe(403);
    expect(await pending.errorResponse?.json()).toEqual({
      error: "管理者の承認待ちです。",
    });

    const pendingAdmin = await requireApiAdmin();
    expect(pendingAdmin.errorResponse?.status).toBe(403);
  });

  it("allows PARTICIPANT in requireApiAuth and rejects in requireApiAdmin", async () => {
    mockAuth.mockResolvedValue({
      user: { id: "u2", role: UserRole.PARTICIPANT, email: "u@example.com" },
    });
    const ok = await requireApiAuth();
    expect(ok.user?.role).toBe(UserRole.PARTICIPANT);

    const forbidden = await requireApiAdmin();
    expect(forbidden.errorResponse?.status).toBe(403);
  });
});
