import { requireAdmin } from "@/lib/auth-helpers";
import { AppShell } from "@/components/AppShell";
import { AdminSubNav } from "@/components/AdminSubNav";
import { PlanPanel } from "@/components/PlanPanel";
import { prisma } from "@/lib/prisma";
import {
  coverage,
  day,
  LEAD,
  loadContext,
  options,
  propose,
  type Slot,
} from "@/lib/plan";
import { utcToJstTimeStr } from "@/lib/jst";

export const dynamic = "force-dynamic";

export default async function PlanPage() {
  const user = await requireAdmin();
  const [ctx, project, people, teams, records] = await Promise.all([
    loadContext(prisma),
    prisma.project.findUnique({ where: { id: 1 } }),
    prisma.user.findMany({ select: { id: true, name: true, email: true } }),
    prisma.team.findMany({
      include: { members: true },
      orderBy: { name: "asc" },
    }),
    prisma.recording.findMany({
      include: {
        participants: true,
        topic: true,
        attempts: { orderBy: { startAt: "asc" } },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
  ]);
  const now = Date.now();
  const names = new Map(people.map((p) => [p.id, p.name ?? p.email]));
  const labels = (ids: string[]) => ids.map((id) => names.get(id)).join(" → ");
  const groups = new Map<string, { jobs: string[]; slots: Slot[] }>();
  for (const r of records) {
    if (r.status !== "DRAFT" || !r.teamId) continue;
    const ids = r.participants.map((p) => p.userId).sort();
    const key = JSON.stringify([
      r.teamId,
      ids,
      r.searchStartDate,
      r.searchEndDate,
      r.durationMinutes,
    ]);
    if (!groups.has(key)) {
      const slots = options(ctx, r, now + LEAD).candidates.map((c) => ({
        ids,
        start: c.recordingStartMs,
        end: c.recordingEndMs,
        date: day(c.recordingStartMs),
        supervisors: coverage(ctx, ids, c.recordingStartMs, c.recordingEndMs),
      }));
      groups.set(key, { jobs: [], slots });
    }
    groups.get(key)!.jobs.push(r.id);
  }
  const picks = propose([...groups.values()], ctx.fixed);
  const speakers = new Set(
    teams.flatMap((t) => t.members.map((m) => m.userId)),
  );
  const missing = [...new Set([...speakers, ...ctx.admins])].filter(
    (id) =>
      !ctx.free[id]?.some((a) => a.startMs < ctx.end && a.endMs > ctx.start),
  );
  const done = records.filter((r) => ctx.completed.has(r.id));
  const draft = records.filter((r) => r.status === "DRAFT");
  const upcoming = records
    .filter((r) => r.status === "CONFIRMED" && !ctx.completed.has(r.id))
    .sort((a, b) => +a.confirmedStartAt! - +b.confirmedStartAt!);
  const metrics = [
    [
      "録音完了",
      done.length + "/84（" + Math.round((done.length / 84) * 100) + "%）",
    ],
    ["正味録音", (done.length / 3).toFixed(2) + " / 28 h"],
    ["確定・未実施", upcoming.filter((r) => +r.confirmedEndAt! > now).length],
    ["日程未確定", draft.length],
    ["うち再収録", draft.filter((r) => r.attempts.length).length],
    ["結果未入力", upcoming.filter((r) => +r.confirmedEndAt! <= now).length],
  ];
  function time(ms: number) {
    return day(ms) + " " + utcToJstTimeStr(new Date(ms));
  }
  const rows = records
    .map((r) => {
      const pick = picks.find((p) => p.id === r.id);
      const at = pick?.start ?? r.confirmedStartAt?.getTime();
      return {
        id: r.id,
        title: r.title,
        team: teams.find((t) => t.id === r.teamId)?.name,
        state: ctx.completed.has(r.id)
          ? "完了"
          : r.status === "CANCELLED"
            ? "中止"
            : r.status === "CONFIRMED"
              ? "確定"
              : r.attempts.length
                ? "再収録"
                : "未確定",
        at: at ? time(at) : "",
        sort: at ?? Number.MAX_SAFE_INTEGER,
        proposal: pick ? new Date(pick.start).toISOString() : null,
        supervisors: labels(pick?.supervisors ?? r.supervisorIds),
        resultStart:
          r.confirmedEndAt &&
          +r.confirmedEndAt <= now &&
          !ctx.completed.has(r.id)
            ? r.confirmedStartAt?.toISOString()
            : null,
        titleText: r.topic?.title ?? "",
        description: r.topic?.description ?? "",
        history: r.attempts.map(
          (a) =>
            time(+a.startAt) + (a.success ? " 完了 " : " 再収録 ") + a.memo +
            (a.localRecordingId ? ` ${a.localRecordingId}（${a.durationSeconds}秒）` : ""),
        ),
      };
    })
    .sort((a, b) => a.sort - b.sort);
  return (
    <AppShell user={user} activePath="/admin">
      <main className="space-y-5 text-sm">
        <AdminSubNav active="plan" />
        <h1 className="text-2xl font-bold">{project?.name ?? "録音計画"}</h1>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {metrics.map(([label, value]) => (
            <div
              key={label}
              className="rounded-xl border border-slate-200 bg-white p-4"
            >
              <div className="text-xs text-slate-500">{label}</div>
              <strong className="text-lg">{value}</strong>
            </div>
          ))}
        </div>
        <div className="grid gap-4 rounded-xl bg-white p-4 sm:grid-cols-2">
          <section>
            <h2 className="font-bold">チーム別の完了数</h2>
            {teams.map((t) => (
              <p key={t.id}>
                {t.name}　{done.filter((r) => r.teamId === t.id).length} / 12
              </p>
            ))}
          </section>
          <section>
            <h2 className="font-bold">話者別の正味録音時間</h2>
            {[...speakers].map((id) => (
              <p key={id}>
                {names.get(id)}　
                {done.filter((r) => r.participants.some((p) => p.userId === id))
                  .length * 20}{" "}
                分
              </p>
            ))}
          </section>
          {project && (
            <p className="sm:col-span-2">
              対象期間の予定未入力　
              {missing.map((id) => names.get(id)).join("、") || "なし"}
            </p>
          )}
        </div>
        <PlanPanel
          rows={rows}
          project={
            project
              ? {
                  name: project.name,
                  start: day(+project.startAt),
                  end: day(+project.endExclusive - 1),
                }
              : null
          }
        />
      </main>
    </AppShell>
  );
}
