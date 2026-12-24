import { UserRole } from "@prisma/client";
import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import { createUserAdapter } from "@/lib/auth-adapter";
import { prisma } from "@/lib/prisma";

export function getInitialAdminEmails(): Set<string> {
  const raw = process.env.ADMIN_EMAILS ?? "";
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function isEnvAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return getInitialAdminEmails().has(email.trim().toLowerCase());
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: createUserAdapter(prisma, isEnvAdminEmail),
  trustHost: true,
  session: { strategy: "jwt" },
  pages: {
    signIn: "/login",
  },
  providers: [
    Google({
      clientId: process.env.AUTH_GOOGLE_ID,
      clientSecret: process.env.AUTH_GOOGLE_SECRET,
      allowDangerousEmailAccountLinking: true,
    }),
  ],
  events: {
    async createUser({ user }) {
      if (isEnvAdminEmail(user.email) && user.id) {
        await prisma.user.update({
          where: { id: user.id },
          data: { role: UserRole.ADMIN },
        });
      }
    },
  },
  callbacks: {
    async signIn({ user, profile }) {
      if (user.id) {
        const existing = await prisma.user.findUnique({
          where: { id: user.id },
          select: {
            role: true,
            name: true,
            image: true,
            emailVerified: true,
          },
        });
        if (existing) {
          const updates: {
            role?: UserRole;
            name?: string;
            image?: string;
            emailVerified?: Date;
          } = {};

          if (
            isEnvAdminEmail(user.email) &&
            existing.role !== UserRole.ADMIN
          ) {
            updates.role = UserRole.ADMIN;
          }
          const profileName =
            typeof profile?.name === "string" ? profile.name : user.name;
          if (!existing.name && profileName) {
            updates.name = profileName;
          }
          const profilePic =
            typeof profile?.picture === "string"
              ? profile.picture
              : user.image;
          if (!existing.image && profilePic) {
            updates.image = profilePic;
          }
          if (!existing.emailVerified) {
            updates.emailVerified = new Date();
          }

          if (Object.keys(updates).length > 0) {
            await prisma.user.update({
              where: { id: user.id },
              data: updates,
            });
          }
        }
      }
      return true;
    },
    async jwt({ token, user }) {
      if (user?.id) {
        token.id = user.id;
      }
      return token;
    },
    async session({ session, token }) {
      const userId = (token.sub ?? token.id) as string | undefined;
      if (userId) {
        const dbUser = await prisma.user.findUnique({
          where: { id: userId },
          select: { id: true, role: true, name: true, email: true, image: true },
        });
        if (dbUser) {
          session.user.id = dbUser.id;
          session.user.role = dbUser.role;
          session.user.name = dbUser.name;
          session.user.email = dbUser.email;
          session.user.image = dbUser.image;
        }
      }
      return session;
    },
  },
});
