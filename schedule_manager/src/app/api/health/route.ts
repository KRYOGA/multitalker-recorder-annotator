import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

function readiness(ready: boolean) {
  return Response.json(
    { status: ready ? "ok" : "unavailable" },
    { status: ready ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}

export async function GET() {
  if (!["AUTH_SECRET", "AUTH_GOOGLE_ID", "AUTH_GOOGLE_SECRET", "ADMIN_EMAILS"]
    .every(key => process.env[key]?.trim())) return readiness(false);

  try {
    // Check permissions and the expected schema without fetching any user data.
    await prisma.$queryRaw`
      SELECT u."role", a."providerAccountId", r."supervisorIds", p."endExclusive",
             t."recordingId", x."bookingVersion", v."startAt"
      FROM "User" u, "Account" a, "Recording" r, "Project" p,
           "Topic" t, "Attempt" x, "Availability" v
      LIMIT 0
    `;
    const rows = await prisma.$queryRaw<
      Array<{ hasPendingEnum: boolean; defaultIsPending: boolean }>
    >`
      SELECT
        EXISTS (
          SELECT 1
          FROM pg_enum e
          JOIN pg_type t ON t.oid = e.enumtypid
          WHERE t.typname = 'UserRole' AND e.enumlabel = 'PENDING'
        ) AS "hasPendingEnum",
        COALESCE(
          (
            SELECT c.column_default LIKE '%PENDING%'
            FROM information_schema.columns c
            WHERE c.table_schema = 'public'
              AND c.table_name = 'User'
              AND c.column_name = 'role'
          ),
          false
        ) AS "defaultIsPending"
    `;
    const row = rows[0];
    if (!row?.hasPendingEnum || !row?.defaultIsPending) {
      return readiness(false);
    }
    return readiness(true);
  } catch {
    return readiness(false);
  }
}
