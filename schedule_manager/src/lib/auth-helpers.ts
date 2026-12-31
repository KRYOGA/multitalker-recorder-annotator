import { UserRole } from "@prisma/client";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { redirect } from "next/navigation";
import { auth } from "@/auth";

export const PARTICIPANT_VIEW_COOKIE = "__Host-participant-view";

export interface SessionUser {
  id: string;
  role: UserRole;
  previewMode?: "admin" | "participant";
  name?: string | null;
  email?: string | null;
  image?: string | null;
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await auth();
  if (!session?.user?.id) {
    return null;
  }
  const role = session.user.role ?? UserRole.PARTICIPANT;
  let previewMode: SessionUser["previewMode"];
  if (process.env.VERCEL_ENV === "preview" && role === UserRole.ADMIN) {
    const view = (await cookies()).get(PARTICIPANT_VIEW_COOKIE);
    previewMode = view?.value === session.user.id ? "participant" : "admin";
  }
  return {
    id: session.user.id,
    role: previewMode === "participant" ? UserRole.PARTICIPANT : role,
    previewMode,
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
