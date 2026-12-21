import { AdminSubNav } from "@/components/AdminSubNav";
import { AppShell } from "@/components/AppShell";
import { AssignmentsClient } from "@/components/AssignmentsClient";
import { ASSIGNABLE_ROLES } from "@/lib/annotator-api";
import { requireAdmin } from "@/lib/auth-helpers";
import { utcToJstDateStr } from "@/lib/jst";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

// Recorded sessions (with a successful take) and who annotates them.
export default async function AdminAssignmentsPage() {
  const user = await requireAdmin();
  const [recordings, annotators] = await Promise.all([
    prisma.recording.findMany({
      where: { attempts: { some: { success: true } } },
      orderBy: [{ team: { name: "asc" } }, { sessionNumber: "asc" }],
      include: {
        team: { select: { name: true } },
        participants: { select: { userId: true } },
        attempts: { where: { success: true }, select: { startAt: true, speakerIds: true } },
        annotations: {
          where: { status: { not: "CANCELLED" } },
          include: { user: { select: { name: true, email: true } } },
        },
      },
    }),
    prisma.user.findMany({
      where: { role: { in: ASSIGNABLE_ROLES } },
      orderBy: [{ name: "asc" }, { email: "asc" }],
      select: { id: true, name: true, email: true },
    }),
  ]);

  return (
    <AppShell user={user} activePath="/admin/assignments">
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">Annotation</h1>
            <p className="mt-1 text-xs text-slate-500 sm:text-sm">
              録音済みのセッションに、1人目（PRIMARY）と2人目（SECOND）のアノテーターを割り当てます。
              そのセッションの話者は担当できません。
            </p>
          </div>
          <AdminSubNav active="assignments" />
        </div>
        <AssignmentsClient
          annotators={annotators.map((a) => ({ id: a.id, name: a.name ?? a.email }))}
          sessions={recordings.map((r) => ({
            id: r.id,
            label: `${r.team?.name ?? r.title}${r.sessionNumber ? ` #${r.sessionNumber}` : ""}`,
            date: r.attempts[0] ? utcToJstDateStr(r.attempts[0].startAt) : null,
            speakerIds: [
              ...new Set([
                ...r.participants.map((p) => p.userId),
                ...r.attempts.flatMap((a) => a.speakerIds),
              ]),
            ],
            assignments: r.annotations.map((a) => ({
              id: a.id,
              role: a.role,
              userId: a.userId,
              userName: a.user.name ?? a.user.email,
              status: a.status,
              dueAt: a.dueAt ? utcToJstDateStr(a.dueAt) : null,
              segments: a.segments,
              done: a.done,
              minutes: a.minutes,
            })),
          }))}
        />
      </div>
    </AppShell>
  );
}
