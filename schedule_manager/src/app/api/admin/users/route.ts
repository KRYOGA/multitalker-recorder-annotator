import { NextResponse } from "next/server";
import { isEnvAdminEmail } from "@/auth";
import { requireApiAdmin } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";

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
