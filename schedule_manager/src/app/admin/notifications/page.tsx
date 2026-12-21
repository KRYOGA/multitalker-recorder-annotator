import { AdminSubNav } from "@/components/AdminSubNav";
import { AppShell } from "@/components/AppShell";
import { NotificationsClient } from "@/components/NotificationsClient";
import { requireAdmin } from "@/lib/auth-helpers";
import { isSmtpConfigured } from "@/lib/mailer";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function AdminNotificationsPage() {
  const user = await requireAdmin();

  const logs = await prisma.notificationLog.findMany({
    orderBy: { sentAt: "desc" },
    take: 50,
    include: {
      recording: { select: { title: true } },
    },
  });

  return (
    <AppShell user={user} activePath="/admin/notifications">
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
              Notifications &amp; Reminders
            </h1>
            <p className="mt-1 text-xs text-slate-500 sm:text-sm">
              メール通知の送信履歴、SMTP設定状況、24時間前・1時間前リマインダーの実行を確認できます。
            </p>
          </div>
          <AdminSubNav active="notifications" />
        </div>

        <NotificationsClient
          smtpConfigured={isSmtpConfigured()}
          cronSecretConfigured={Boolean(process.env.CRON_SECRET?.trim())}
          logs={logs.map((l) => ({
            id: l.id,
            recordingId: l.recordingId,
            recordingTitle: l.recording.title,
            type: l.type,
            status: l.status,
            recipients: l.recipients,
            subject: l.subject,
            errorMessage: l.errorMessage,
            sentAt: l.sentAt.toISOString(),
          }))}
        />
      </div>
    </AppShell>
  );
}
