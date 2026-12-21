import { NextResponse } from "next/server";
import { requireAnnotatorApi } from "@/lib/annotator-api";
import { prisma } from "@/lib/prisma";
import { annotatorUserIdsSchema } from "@/lib/validation";

// GET /api/annotator/users?ids=a,b: display names only when asked, never emails.
export async function GET(request: Request) {
  const denied = requireAnnotatorApi(request);
  if (denied) return denied;
  const ids = annotatorUserIdsSchema.safeParse(
    new URL(request.url).searchParams.get("ids") ?? "",
  );
  if (!ids.success)
    return NextResponse.json({ error: "Invalid ids" }, { status: 400 });
  const users = await prisma.user.findMany({
    where: { id: { in: ids.data } },
    select: { id: true, name: true },
  });
  return NextResponse.json(
    { users: users.map((u) => ({ id: u.id, name: u.name ?? "" })) },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
