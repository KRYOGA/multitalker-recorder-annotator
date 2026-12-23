import { UserRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { redirect } from "next/navigation";
import { auth } from "@/auth";

export interface SessionUser {
  id: string;
  role: UserRole;
  name?: string | null;
  email?: string | null;
  image?: string | null;
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await auth();
  if (!session?.user?.id) {
    return null;
  }
  return {
    id: session.user.id,
    role: session.user.role ?? UserRole.PENDING,
    name: session.user.name,
    email: session.user.email,
    image: session.user.image,
  };
}

export async function requireAuth(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) {
    redirect("/login");
  }
  if (user.role === UserRole.PENDING) {
    redirect("/pending");
  }
  return user;
}

export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireAuth();
  if (user.role !== UserRole.ADMIN) {
    redirect("/");
  }
  return user;
}

export async function requireApiAuth(): Promise<
  { user: SessionUser; errorResponse?: never } | { user?: never; errorResponse: NextResponse }
> {
  const user = await getSessionUser();
  if (!user) {
    return {
      errorResponse: NextResponse.json(
        { error: "認証が必要です。ログインしてください。" },
        { status: 401 },
      ),
    };
  }
  if (user.role === UserRole.PENDING) {
    return {
      errorResponse: NextResponse.json(
        { error: "管理者の承認待ちです。" },
        { status: 403 },
      ),
    };
  }
  return { user };
}

export async function requireApiAdmin(): Promise<
  { user: SessionUser; errorResponse?: never } | { user?: never; errorResponse: NextResponse }
> {
  const authResult = await requireApiAuth();
  if (authResult.errorResponse) {
    return authResult;
  }
  if (authResult.user.role !== UserRole.ADMIN) {
    return {
      errorResponse: NextResponse.json(
        { error: "この操作には管理者権限が必要です。" },
        { status: 403 },
      ),
    };
  }
  return { user: authResult.user };
}
