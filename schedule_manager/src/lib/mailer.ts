import nodemailer from "nodemailer";

export interface MailAttachmentIcs {
  content: string;
  method: "REQUEST" | "CANCEL";
  filename?: string;
}

export interface SendMailOptions {
  to: string[];
  subject: string;
  text: string;
  html?: string;
  ics?: MailAttachmentIcs;
}

export interface SendMailResult {
  status: "SENT" | "SKIPPED" | "FAILED";
  errorMessage: string | null;
}

export function isSmtpConfigured(): boolean {
  return Boolean(
    process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim(),
  );
}

export function getMailerFrom(): string {
  return (
    process.env.SMTP_FROM?.trim() ||
    process.env.SMTP_USER?.trim() ||
    "noreply@schedule-manager.local"
  );
}

export function getMailerFromEmail(): string {
  const from = getMailerFrom();
  const match = /<([^>]+)>/.exec(from);
  return match ? match[1].trim() : from;
}

export async function sendMail(options: SendMailOptions): Promise<SendMailResult> {
  const recipients = Array.from(
    new Set(options.to.map((e) => e.trim()).filter(Boolean)),
  );

  if (recipients.length === 0) {
    return {
      status: "SKIPPED",
      errorMessage: "宛先参加者が0名のためスキップしました。",
    };
  }

  if (!isSmtpConfigured()) {
    return {
      status: "SKIPPED",
      errorMessage: "SMTP未設定のため送信をスキップしました。",
    };
  }

  try {
    const port = Number(process.env.SMTP_PORT || 587);
    const transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST!.trim(),
      port,
      secure: port === 465,
      auth: {
        user: process.env.SMTP_USER!.trim(),
        pass: process.env.SMTP_PASS!.trim(),
      },
    });

    await transport.sendMail({
      from: getMailerFrom(),
      to: recipients.join(", "),
      subject: options.subject,
      text: options.text,
      html: options.html,
      ...(options.ics
        ? {
            icalEvent: {
              filename: options.ics.filename ?? "recording.ics",
              method: options.ics.method,
              content: options.ics.content,
            },
          }
        : {}),
    });

    return { status: "SENT", errorMessage: null };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "メール送信中にエラーが発生しました。";
    console.error("[mailer:failed]", message);
    return {
      status: "FAILED",
      errorMessage: message,
    };
  }
}
