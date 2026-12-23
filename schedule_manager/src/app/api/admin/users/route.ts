import { Prisma, UserRole } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { isEnvAdminEmail } from "@/auth";
import { requireApiAdmin } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";
import { createUserSchema } from "@/lib/validation";

export async function GET() {
  const authResult = await requireApiAdmin();
  if (authResult.errorResponse) return authResult.errorResponse;

  const users = await prisma.user.findMany({
    orderBy: [{ role: "desc" }, { createdAt: "asc" }],
    select: {
      id: true,
      name: true,
      email: true,
      image: true,
      role: true,
      createdAt: true,
      _count: {
        select: {
          availabilities: true,
          recordingParticipants: true,
        },
      },
    },
  });

  return NextResponse.json({
    users: users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      image: u.image,
      role: u.role,
      createdAt: u.createdAt.toISOString(),
      availabilityCount: u._count.availabilities,
      recordingCount: u._count.recordingParticipants,
      isEnvAdmin: isEnvAdminEmail(u.email),
    })),
  });
}

export async function POST(request: NextRequest) {
  const authResult = await requireApiAdmin();
  if (authResult.errorResponse) return authResult.errorResponse;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "リクエスト形式が不正です。" },
      { status: 400 },
    );
  }

  const parsed = createUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? "入力内容を確認してください。",
      },
      { status: 400 },
    );
  }

  const email = parsed.data.email;
  const name = parsed.data.name ?? null;
  const envAdmin = isEnvAdminEmail(email);
  const role = envAdmin ? UserRole.ADMIN : (parsed.data.role as UserRole);

  const existing = await prisma.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { id: true },
  });
  if (existing) {
    return NextResponse.json(
      { error: "このメールアドレスは既に登録されています。" },
      { status: 409 },
    );
  }

  try {
    const created = await prisma.user.create({
      data: { email, name, role },
      select: {
        id: true,
        name: true,
        email: true,
        image: true,
        role: true,
      },
    });

    return NextResponse.json(
      {
        user: {
          ...created,
          availabilityCount: 0,
          recordingCount: 0,
          isEnvAdmin: envAdmin,
        },
      },
      { status: 201 },
    );
  } catch (e) {
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === "P2002"
    ) {
      return NextResponse.json(
        { error: "このメールアドレスは既に登録されています。" },
        { status: 409 },
      );
    }
    throw e;
  }
}
