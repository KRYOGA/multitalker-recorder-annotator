import {
  formatJstFullDateLabel,
  utcToJstDateStr,
  utcToJstTimeStr,
} from "./jst";

export interface GenerateIcsParams {
  recordingId: string;
  title: string;
  teamName?: string | null;
  startAt: Date;
  endAt: Date;
  beforeBufferMinutes: number;
  afterBufferMinutes: number;
  location?: string | null;
  notes?: string | null;
  sequence: number;
  method: "REQUEST" | "CANCEL";
  organizerEmail?: string;
  attendees?: { name?: string | null; email: string }[];
  now?: Date;
}

function formatUtcIcsTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}` +
    `${pad(date.getUTCMonth() + 1)}` +
    `${pad(date.getUTCDate())}T` +
    `${pad(date.getUTCHours())}` +
    `${pad(date.getUTCMinutes())}` +
    `${pad(date.getUTCSeconds())}Z`
  );
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function foldIcsLine(line: string): string {
  // RFC 5545 recommends folding lines longer than 75 octets; keep simple & safe by character chunking <= 70
  if (line.length <= 70) return line;
  const parts: string[] = [];
  let remaining = line;
  parts.push(remaining.slice(0, 70));
  remaining = remaining.slice(70);
  while (remaining.length > 0) {
    parts.push(" " + remaining.slice(0, 69));
    remaining = remaining.slice(69);
  }
  return parts.join("\r\n");
}

export function generateRecordingIcs(params: GenerateIcsParams): string {
  const {
    recordingId,
    title,
    teamName,
    startAt,
    endAt,
    beforeBufferMinutes,
    afterBufferMinutes,
    location,
    notes,
    sequence,
    method,
    organizerEmail,
    attendees = [],
    now = new Date(),
  } = params;

  const summary = teamName ? `[${teamName}] ${title}` : title;
  const dateLabel = formatJstFullDateLabel(utcToJstDateStr(startAt));
  const mainRange = `${utcToJstTimeStr(startAt)}〜${utcToJstTimeStr(endAt)}`;
  const blkStart = new Date(startAt.getTime() - beforeBufferMinutes * 60_000);
  const blkEnd = new Date(endAt.getTime() + afterBufferMinutes * 60_000);
  const blkRange = `${utcToJstTimeStr(blkStart)}〜${utcToJstTimeStr(blkEnd)}`;

  const descriptionLines = [
    `日程 (JST): ${dateLabel} ${mainRange}`,
    `前後バッファ含む拘束時間: ${blkRange} (前${beforeBufferMinutes}分 / 後${afterBufferMinutes}分)`,
  ];
  if (location) {
    descriptionLines.push(`場所: ${location}`);
  }
  if (notes) {
    descriptionLines.push(`メモ: ${notes}`);
  }

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Recording Schedule Manager//JP",
    "CALSCALE:GREGORIAN",
    `METHOD:${method}`,
    "BEGIN:VEVENT",
    `UID:recording-${recordingId}@schedule-manager`,
    `DTSTAMP:${formatUtcIcsTimestamp(now)}`,
    `DTSTART:${formatUtcIcsTimestamp(startAt)}`,
    `DTEND:${formatUtcIcsTimestamp(endAt)}`,
    `SEQUENCE:${sequence}`,
    `STATUS:${method === "CANCEL" ? "CANCELLED" : "CONFIRMED"}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(descriptionLines.join("\n"))}`,
  ];

  if (location) {
    lines.push(`LOCATION:${escapeIcsText(location)}`);
  }

  if (organizerEmail) {
    lines.push(`ORGANIZER;CN=Recording Manager:mailto:${organizerEmail}`);
  }

  for (const att of attendees) {
    const cn = att.name ? `;CN=${escapeIcsText(att.name)}` : "";
    lines.push(
      `ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=${method === "CANCEL" ? "DECLINED" : "ACCEPTED"}${cn}:mailto:${att.email}`,
    );
  }

  if (method === "REQUEST") {
    lines.push(
      "BEGIN:VALARM",
      "TRIGGER:-PT1H",
      "ACTION:DISPLAY",
      `DESCRIPTION:${escapeIcsText(`${summary} 開始1時間前`)}`,
      "END:VALARM",
    );
  }

  lines.push("END:VEVENT", "END:VCALENDAR");

  return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}
