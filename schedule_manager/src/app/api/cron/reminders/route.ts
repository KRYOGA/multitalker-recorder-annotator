import { UserRole } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth-helpers";
import { runDueReminders } from "@/lib/notification-service";

async function isAuthorized(request: NextRequest): Promise<boolean> {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (cronSecret) {
    const authHeader = request.headers.get("authorization");
    const headerSecret = request.headers.get("x-cron-secret");
    if (
      authHeader === `Bearer ${cronSecret}` ||
      headerSecret === cronSecret
    ) {
      return true;
    }
  }

  const user = await getSessionUser();
  return user?.role === UserRole.ADMIN;
}

async function handleReminders(request: NextRequest) {
  if (!(await isAuthorized(request))) {
    return NextResponse.json({ error: "認証が必要です。" }, { status: 401 });
  }

  const result = await runDueReminders(new Date());
  return NextResponse.json(result);
}

export async function GET(request: NextRequest) {
  return handleReminders(request);
}

export async function POST(request: NextRequest) {
  return handleReminders(request);
}
