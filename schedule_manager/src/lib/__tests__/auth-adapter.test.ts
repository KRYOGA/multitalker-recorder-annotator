import { type PrismaClient, UserRole } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { createUserAdapter } from "../auth-adapter";

describe("createUserAdapter", () => {
  it("looks up users by normalized case-insensitive email", async () => {
    const findFirst = vi.fn().mockResolvedValue({
      id: "u1",
      email: "alice@example.com",
      role: UserRole.PARTICIPANT,
    });
    const db = { user: { findFirst } } as unknown as PrismaClient;
    const adapter = createUserAdapter(db, () => false);

    const user = await adapter.getUserByEmail!("  Alice@Example.COM ");
    expect(findFirst).toHaveBeenCalledWith({
      where: { email: { equals: "alice@example.com", mode: "insensitive" } },
    });
    expect(user?.id).toBe("u1");
  });

  it("creates unknown users as PENDING with lowercased email", async () => {
    const create = vi.fn().mockImplementation(async ({ data }) => ({
      id: "u2",
      ...data,
    }));
    const db = { user: { create } } as unknown as PrismaClient;
    const adapter = createUserAdapter(db, () => false);

    const created = await adapter.createUser!({
      id: "ignored",
      email: "  New.User@Example.COM ",
      name: "New User",
      emailVerified: null,
      image: null,
    });
    expect(create).toHaveBeenCalledWith({
      data: {
        name: "New User",
        email: "new.user@example.com",
        emailVerified: null,
        image: null,
        role: UserRole.PENDING,
      },
    });
    expect(created.email).toBe("new.user@example.com");
  });

  it("creates ADMIN_EMAILS users as ADMIN", async () => {
    const create = vi.fn().mockImplementation(async ({ data }) => ({
      id: "u3",
      ...data,
    }));
    const db = { user: { create } } as unknown as PrismaClient;
    const adapter = createUserAdapter(
      db,
      (email) => email === "admin@example.com",
    );

    await adapter.createUser!({
      id: "ignored",
      email: "Admin@Example.COM",
      name: "Admin",
      emailVerified: null,
      image: null,
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: "admin@example.com",
          role: UserRole.ADMIN,
        }),
      }),
    );
  });
});
