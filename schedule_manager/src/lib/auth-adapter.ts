import { PrismaAdapter } from "@auth/prisma-adapter";
import { PrismaClient, UserRole } from "@prisma/client";
import type { Adapter, AdapterUser } from "next-auth/adapters";

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function createUserAdapter(
  db: PrismaClient,
  isEnvAdmin: (email: string | null | undefined) => boolean,
): Adapter {
  const base = PrismaAdapter(db);

  return {
    ...base,
    async getUserByEmail(email: string) {
      const normalized = normalizeEmail(email);
      const user = await db.user.findFirst({
        where: { email: { equals: normalized, mode: "insensitive" } },
      });
      return user as AdapterUser | null;
    },
    async createUser(data) {
      const normalizedEmail = normalizeEmail(data.email);
      const role = isEnvAdmin(normalizedEmail)
        ? UserRole.ADMIN
        : UserRole.PENDING;
      const created = await db.user.create({
        data: {
          name: data.name ?? null,
          email: normalizedEmail,
          emailVerified: data.emailVerified ?? null,
          image: data.image ?? null,
          role,
        },
      });
      return created as AdapterUser;
    },
  };
}
