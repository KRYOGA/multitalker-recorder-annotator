import {
  NotificationStatus,
  NotificationType,
  RecordingStatus,
} from "@prisma/client";
import { generateRecordingIcs } from "./ics";
import {
  formatJstFullDateLabel,
  utcToJstDateStr,
  utcToJstTimeStr,
} from "./jst";
import { getMailerFromEmail, sendMail } from "./mailer";
import { prisma } from "./prisma";
import { getDueReminderTypes } from "./reminders";

export interface NotificationRecordingInput {
  id: string;
  title: string;
  durationMinutes: number;
  beforeBufferMinutes: number;
  afterBufferMinutes: number;
  location: string | null;
  notes: string | null;
  calendarSequence: number;
  team?: { name: string } | null;
  participants: {
    user: {
      id: string;
      name: string | null;
      email: string;
    };
  }[];
}

export interface SendNotificationParams {
  recording: NotificationRecordingInput;
  type: NotificationType;
  eventStartAt?: Date | null;
  eventEndAt?: Date | null;
  previousStartAt?: Date | null;
  previousEndAt?: Date | null;
}

export interface NotificationOutcome {
  type: NotificationType;
  status: NotificationStatus;
  recipientCount: number;
  errorMessage: string | null;
}

function formatSlotJst(
  startAt: Date,
  endAt: Date,
  beforeBufferMinutes: number,
  afterBufferMinutes: number,
): { dateLabel: string; mainRange: string; bufferedRange: string } {
  const dateLabel = formatJstFullDateLabel(utcToJstDateStr(startAt));
  const mainRange = `${utcToJstTimeStr(startAt)} 〜 ${utcToJstTimeStr(endAt)}`;
  const blkStart = new Date(startAt.getTime() - beforeBufferMinutes * 60_000);
  const blkEnd = new Date(endAt.getTime() + afterBufferMinutes * 60_000);
  const bufferedRange = `${utcToJstTimeStr(blkStart)} 〜 ${utcToJstTimeStr(blkEnd)}`;
  return { dateLabel, mainRange, bufferedRange };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildMessage(params: SendNotificationParams): {
  subject: string;
  text: string;
  html: string;
  icsMethod: "REQUEST" | "CANCEL" | null;
} {
  const {
    recording,
    type,
    eventStartAt,
    eventEndAt,
    previousStartAt,
    previousEndAt,
  } = params;

  const prefix = recording.team ? `[${recording.team.name}] ` : "";
  const titleWithTeam = `${prefix}${recording.title}`;

  let subjectPrefix = "";
  let lead = "";
  let icsMethod: "REQUEST" | "CANCEL" | null = null;

  switch (type) {
    case NotificationType.BOOKING_CONFIRMED:
      subjectPrefix = "【日程確定】";
      lead = "以下のRecordingの日程が確定しました。";
      icsMethod = "REQUEST";
      break;
    case NotificationType.BOOKING_RESCHEDULED:
      subjectPrefix = "【日程変更】";
      lead = "以下のRecordingの確定日程が変更されました。";
      icsMethod = "REQUEST";
      break;
    case NotificationType.BOOKING_CANCELLED:
      subjectPrefix = "【予約キャンセル】";
      lead =
        "以下のRecordingの確定済み日程がキャンセルされました（再調整となります）。";
      icsMethod = eventStartAt && eventEndAt ? "CANCEL" : null;
      break;
    case NotificationType.RECORDING_ABORTED:
      subjectPrefix = "【Recording中止】";
      lead = "以下のRecordingは中止（終了）となりました。";
      icsMethod = eventStartAt && eventEndAt ? "CANCEL" : null;
      break;
    case NotificationType.REMINDER_24H:
      subjectPrefix = "【リマインダー：24時間前】";
      lead = "明日実施予定のRecordingのリマインダーをお送りします。";
      icsMethod = "REQUEST";
      break;
    case NotificationType.REMINDER_1H:
      subjectPrefix = "【リマインダー：開始1時間前】";
      lead = "まもなく開始予定のRecordingのリマインダーをお送りします。";
      icsMethod = "REQUEST";
      break;
  }

  const subject = `${subjectPrefix}${titleWithTeam}`;
  const lines: string[] = [
    lead,
    "",
    `■ Recording: ${titleWithTeam}`,
  ];

  if (eventStartAt && eventEndAt) {
    const slot = formatSlotJst(
      eventStartAt,
      eventEndAt,
      recording.beforeBufferMinutes,
      recording.afterBufferMinutes,
    );
    const label =
      type === NotificationType.BOOKING_CANCELLED ||
      type === NotificationType.RECORDING_ABORTED
        ? "■ キャンセル前の予定日時 (JST)"
        : "■ 日時 (JST)";
    lines.push(`${label}: ${slot.dateLabel} ${slot.mainRange}`);
    lines.push(
      `■ 前後バッファ含む拘束時間: ${slot.bufferedRange}（本番 ${recording.durationMinutes}分 / 前${recording.beforeBufferMinutes}分・後${recording.afterBufferMinutes}分）`,
    );
  }

  if (
    type === NotificationType.BOOKING_RESCHEDULED &&
    previousStartAt &&
    previousEndAt
  ) {
    const prev = formatSlotJst(
      previousStartAt,
      previousEndAt,
      recording.beforeBufferMinutes,
      recording.afterBufferMinutes,
    );
    lines.push(`■ 変更前の日時 (JST): ${prev.dateLabel} ${prev.mainRange}`);
  }

  if (recording.location) {
    lines.push(`■ 場所: ${recording.location}`);
  }

  if (recording.participants.length > 0) {
    lines.push(
      `■ 参加者: ${recording.participants.map((p) => p.user.name ?? p.user.email).join("、")}`,
    );
  }

  if (recording.notes) {
    lines.push("", "■ メモ:", recording.notes);
  }

  if (icsMethod) {
    lines.push(
      "",
      icsMethod === "REQUEST"
        ? "※添付の .ics ファイルからGoogleカレンダー等へ予定を登録・更新できます。"
        : "※添付の .ics ファイルからカレンダー上の予定キャンセルを反映できます。",
    );
  }

  const text = lines.join("\n");
  const html = `<div style="font-family:sans-serif;line-height:1.6;color:#0f172a;">${lines
    .map((line) => (line === "" ? "<br/>" : `<p style="margin:2px 0;">${escapeHtml(line)}</p>`))
    .join("")}</div>`;

  return { subject, text, html, icsMethod };
}

export async function sendRecordingNotification(
  params: SendNotificationParams,
): Promise<NotificationOutcome> {
  const { recording, type, eventStartAt, eventEndAt } = params;
  const recipientEmails = Array.from(
    new Set(
      recording.participants
        .map((p) => p.user.email.trim().toLowerCase())
        .filter(Boolean),
    ),
  );

  const { subject, text, html, icsMethod } = buildMessage(params);

  let icsAttachment:
    | { content: string; method: "REQUEST" | "CANCEL"; filename: string }
    | undefined;

  if (icsMethod && eventStartAt && eventEndAt) {
    const icsContent = generateRecordingIcs({
      recordingId: recording.id,
      title: recording.title,
      teamName: recording.team?.name,
      startAt: eventStartAt,
      endAt: eventEndAt,
      beforeBufferMinutes: recording.beforeBufferMinutes,
      afterBufferMinutes: recording.afterBufferMinutes,
      location: recording.location,
      notes: recording.notes,
      sequence: recording.calendarSequence,
      method: icsMethod,
      organizerEmail: getMailerFromEmail(),
      attendees: recording.participants.map((p) => ({
        name: p.user.name,
        email: p.user.email,
      })),
    });

    icsAttachment = {
      content: icsContent,
      method: icsMethod,
      filename: "recording.ics",
    };
  }

  const sendRes = await sendMail({
    to: recipientEmails,
    subject,
    text,
    html,
    ics: icsAttachment,
  });

  const statusEnum =
    sendRes.status === "SENT"
      ? NotificationStatus.SENT
      : sendRes.status === "FAILED"
        ? NotificationStatus.FAILED
        : NotificationStatus.SKIPPED;

  await prisma.notificationLog.create({
    data: {
      recordingId: recording.id,
      type,
      status: statusEnum,
      recipients: recipientEmails.join(", "),
      subject,
      targetStartAt: eventStartAt ?? null,
      errorMessage: sendRes.errorMessage,
    },
  });

  return {
    type,
    status: statusEnum,
    recipientCount: recipientEmails.length,
    errorMessage: sendRes.errorMessage,
  };
}

export async function runDueReminders(now: Date = new Date()) {
  const horizon = new Date(now.getTime() + 24 * 60 * 60 * 1000);

  const recordings = await prisma.recording.findMany({
    where: {
      status: RecordingStatus.CONFIRMED,
      confirmedStartAt: {
        gt: now,
        lte: horizon,
      },
      confirmedEndAt: { not: null },
    },
    include: {
      team: { select: { name: true } },
      participants: {
        include: {
          user: { select: { id: true, name: true, email: true } },
        },
      },
      notifications: {
        where: {
          type: {
            in: [NotificationType.REMINDER_24H, NotificationType.REMINDER_1H],
          },
          status: {
            in: [NotificationStatus.SENT, NotificationStatus.SKIPPED],
          },
        },
        select: {
          type: true,
          targetStartAt: true,
        },
      },
    },
  });

  let sentCount = 0;
  let skippedCount = 0;
  let failedCount = 0;
  const details: {
    recordingId: string;
    title: string;
    type: NotificationType;
    status: NotificationStatus;
  }[] = [];

  for (const rec of recordings) {
    if (!rec.confirmedStartAt || !rec.confirmedEndAt) continue;

    const targetMs = rec.confirmedStartAt.getTime();
    const sentTypesForTargetStart = rec.notifications
      .filter((n) => n.targetStartAt?.getTime() === targetMs)
      .map((n) => n.type);

    const dueTypes = getDueReminderTypes({
      confirmedStartAt: rec.confirmedStartAt,
      now,
      sentTypesForTargetStart,
    });

    for (const dueType of dueTypes) {
      const notifType =
        dueType === "REMINDER_24H"
          ? NotificationType.REMINDER_24H
          : NotificationType.REMINDER_1H;

      const outcome = await sendRecordingNotification({
        recording: rec,
        type: notifType,
        eventStartAt: rec.confirmedStartAt,
        eventEndAt: rec.confirmedEndAt,
      });

      if (outcome.status === NotificationStatus.SENT) sentCount++;
      else if (outcome.status === NotificationStatus.FAILED) failedCount++;
      else skippedCount++;

      details.push({
        recordingId: rec.id,
        title: rec.title,
        type: notifType,
        status: outcome.status,
      });
    }
  }

  return {
    checkedCount: recordings.length,
    sentCount,
    skippedCount,
    failedCount,
    details,
  };
}
