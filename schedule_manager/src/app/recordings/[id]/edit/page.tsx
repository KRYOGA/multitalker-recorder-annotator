import { notFound } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { RecordingForm } from "@/components/RecordingForm";
import { requireAdmin } from "@/lib/auth-helpers";
import { utcToJstDateStr } from "@/lib/jst";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function EditRecordingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireAdmin();
  const { id } = await params;

  const [recording, users, teams] = await Promise.all([
    prisma.recording.findUnique({
      where: { id },
      include: { participants: { select: { userId: true } } },
    }),
    prisma.user.findMany({
      orderBy: [{ name: "asc" }, { email: "asc" }],
      select: { id: true, name: true, email: true, role: true },
    }),
    prisma.team.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        color: true,
        members: { select: { userId: true } },
      },
    }),
  ]);

  if (!recording) {
    notFound();
  }

  return (
    <AppShell user={user} activePath="/recordings">
      <div className="mx-auto max-w-3xl space-y-5">
        <div>
          <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
            Recordingを編集
          </h1>
          <p className="mt-1 text-xs text-slate-500 sm:text-sm">
            {recording.title}
          </p>
        </div>

        <RecordingForm
          mode="edit"
          currentUserId={user.id}
          users={users}
          teams={teams.map((t) => ({
            id: t.id,
            name: t.name,
            color: t.color,
            memberIds: t.members.map((m) => m.userId),
          }))}
          initialData={{
            id: recording.id,
            title: recording.title,
            teamId: recording.teamId,
            participantIds: recording.participants.map((p) => p.userId),
            durationMinutes: recording.durationMinutes,
            beforeBufferMinutes: recording.beforeBufferMinutes,
            afterBufferMinutes: recording.afterBufferMinutes,
            location: recording.location ?? "",
            notes: recording.notes ?? "",
            searchStartDate: recording.searchStartDate
              ? utcToJstDateStr(recording.searchStartDate)
              : "",
            searchEndDate: recording.searchEndDate
              ? utcToJstDateStr(recording.searchEndDate)
              : "",
          }}
        />
      </div>
    </AppShell>
  );
}
