import { NextResponse } from "next/server";
import { requireAnnotatorApi, toAnnotatorAssignment } from "@/lib/annotator-api";
import { prisma } from "@/lib/prisma";

// GET /api/annotator/assignments: every assignment; the annotator ignores CANCELLED.
export async function GET(request: Request) {
  const denied = requireAnnotatorApi(request);
  if (denied) return denied;
  const rows = await prisma.annotationAssignment.findMany({
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return NextResponse.json(
    { assignments: rows.map(toAnnotatorAssignment) },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
