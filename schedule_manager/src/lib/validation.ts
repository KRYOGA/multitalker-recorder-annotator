import { z } from "zod";
import {
  AVAILABILITY_END_TIME,
  AVAILABILITY_START_TIME,
  isTenMinuteTick,
  isWithinAvailabilityHours,
  jstDateStartToUtc,
} from "./jst";
import { TEAM_COLOR_KEYS } from "./team-colors";

const MIN_AVAILABILITY_SPAN_MS = 20 * 60 * 1000;

export const availabilityPayloadSchema = z
  .object({
    startAt: z.string().datetime({ offset: true }).or(z.string().datetime()),
    endAt: z.string().datetime({ offset: true }).or(z.string().datetime()),
  })
  .superRefine((val, ctx) => {
    const start = new Date(val.startAt);
    const end = new Date(val.endAt);

    if (!isTenMinuteTick(start)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["startAt"],
        message: "開始時刻は10分刻みで指定してください。",
      });
    }
    if (!isTenMinuteTick(end)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endAt"],
        message: "終了時刻は10分刻みで指定してください。",
      });
    }
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
      const diffMs = end.getTime() - start.getTime();
      if (diffMs <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["endAt"],
          message: "終了時刻は開始時刻より後に設定してください。",
        });
      } else if (diffMs < MIN_AVAILABILITY_SPAN_MS) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["endAt"],
          message: "参加可能日時は20分以上で登録してください。",
        });
      }
      if (diffMs > 0 && !isWithinAvailabilityHours(start, end)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["endAt"],
          message: `参加可能日時は同じ日の${AVAILABILITY_START_TIME}〜${AVAILABILITY_END_TIME}の範囲で登録してください。`,
        });
      }
    }
  });

const optionalDateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "日付は YYYY-MM-DD 形式で指定してください。")
  .nullable()
  .optional()
  .or(z.literal(""));

export const recordingPayloadSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, "タイトルは必須です。")
      .max(120, "タイトルは120文字以内で入力してください。"),
    participantIds: z
      .array(z.string().min(1))
      .min(1, "参加者を1名以上選択してください。")
      .transform((ids) => Array.from(new Set(ids)))
      .refine((ids) => ids.length === 4, "話者は4名必要です。"),
    durationMinutes: z.literal(20),
    beforeBufferMinutes: z.literal(0),
    afterBufferMinutes: z.literal(0),
    location: z.string().trim().max(120).nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
    searchStartDate: optionalDateString,
    searchEndDate: optionalDateString,
    teamId: z.string().min(1),
    sessionCount: z
      .number()
      .int("作成セッション数は整数で指定してください。")
      .min(1, "作成セッション数は1以上で指定してください。")
      .max(12, "作成セッション数は一度に12件まで指定できます。")
      .optional()
      .default(1),
  })
  .superRefine((val, ctx) => {
    const startStr = val.searchStartDate || null;
    const endStr = val.searchEndDate || null;
    if (startStr && endStr) {
      const s = jstDateStartToUtc(startStr);
      const e = jstDateStartToUtc(endStr);
      if (e.getTime() < s.getTime()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["searchEndDate"],
          message: "対象期間の終了日は開始日以降を指定してください。",
        });
      }
    }
  });

export const updateUserRoleSchema = z.object({
  role: z.enum(["PARTICIPANT", "ADMIN", "ANNOTATOR"]),
});

export const confirmBookingSchema = z.object({
  proposalOnly: z.boolean().default(false),
  directlyConfirmed: z.boolean().default(false),
  // The status the admin's screen showed. A stale screen gets 409 instead of
  // silently moving a booking another admin has just confirmed or changed.
  expectedStatus: z.enum(["DRAFT", "CONFIRMED", "CANCELLED"]).optional(),
  // The booking revision (calendarSequence) the screen showed. The status alone
  // still matches after another admin moves a confirmed booking.
  expectedSequence: z.number().int().nonnegative().optional(),
  startAt: z
    .string()
    .datetime({ offset: true })
    .or(z.string().datetime())
    .refine((val) => {
      const d = new Date(val);
      return !Number.isNaN(d.getTime()) && d.getTime() % (5 * 60 * 1000) === 0;
    }, "開始時刻は5分刻みで指定してください。"),
});

export const cancelBookingSchema = z
  .object({ expectedSequence: z.number().int().nonnegative().optional() })
  .default({});


export const recordingStatusSchema = z.object({
  status: z.enum(["DRAFT", "CANCELLED"]),
});

export const teamPayloadSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "チーム名は必須です。")
    .max(60, "チーム名は60文字以内で入力してください。"),
  color: z.enum(TEAM_COLOR_KEYS).default("indigo"),
  description: z.string().trim().max(300).nullable().optional(),
  memberIds: z
    .array(z.string().min(1))
    .optional()
    .default([])
    .transform((ids) => Array.from(new Set(ids))),
  inviteMembers: z
    .array(
      z.object({
        email: z
          .string()
          .trim()
          .toLowerCase()
          .email("有効なメールアドレスを入力してください。"),
        name: z.string().trim().max(80).nullable().optional(),
      }),
    )
    .optional()
    .default([]),
});

export const planActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("project"),
    name: z.string().trim().min(1).max(120),
    start: z.string().date(),
    end: z.string().date(),
  }),
  z.object({
    action: z.literal("topic"),
    id: z.string().min(1),
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(4000),
  }),
  z.object({
    action: z.literal("result"),
    id: z.string().min(1),
    start: z.string().datetime(),
    success: z.boolean(),
    memo: z.string().trim().max(2000),
  }),
]);

export const recorderDate = z.string().date();
export const recorderResult = z.object({
  startTime: z.string().datetime(),
  version: z.string().regex(/^[a-f0-9]{64}$/),
  recordingId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
  durationSeconds: z.number().int().min(0).max(86400),
  status: z.enum(["completed", "retry"]),
}).strict();

// Any origin works here: it only shows whether a path stays on its own site.
const PATH_BASE = "https://same-site.invalid";

/**
 * A path on this site (`/path?query`). It is parsed the way a browser does,
 * because browsers drop tabs and newlines: "/\t/evil.example" is another site.
 */
export const sameSitePathSchema = z.string().refine((path) => {
  if (!path.startsWith("/") || /[\\\p{Cc}]/u.test(path)) return false;
  try {
    const url = new URL(path, PATH_BASE);
    // "/.//evil.example" normalizes to "//evil.example".
    return url.origin === PATH_BASE && !url.pathname.startsWith("//");
  } catch {
    return false;
  }
}, "同じサイト内のパスを指定してください。");

const themeTitleSchema = z
  .string()
  .trim()
  .min(1, "テーマ名は必須です。")
  .max(200, "テーマ名は200文字以内で入力してください。");

const themeDescriptionSchema = z
  .string()
  .trim()
  .max(4000, "説明は4000文字以内で入力してください。")
  .optional()
  .default("");

const themeOpinionSchema = z
  .string()
  .trim()
  .max(2000, "賛成・反対の意見は2000文字以内で入力してください。")
  .optional()
  .default("");

export const themeActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"),
    teamId: z.string().min(1, "チームを指定してください。"),
    title: themeTitleSchema,
    description: themeDescriptionSchema,
    pro: themeOpinionSchema,
    con: themeOpinionSchema,
  }),
  z.object({
    action: z.literal("update"),
    expectedTitles: z.array(themeTitleSchema).max(12).optional(),
    teamId: z.string().min(1, "チームを指定してください。"),
    position: z.number().int().positive("順番は1以上の整数で指定してください。"),
    title: themeTitleSchema,
    description: themeDescriptionSchema,
    pro: themeOpinionSchema,
    con: themeOpinionSchema,
  }),
  z.object({
    action: z.literal("delete"),
    expectedTitles: z.array(themeTitleSchema).max(12).optional(),
    teamId: z.string().min(1, "チームを指定してください。"),
    position: z.number().int().positive("順番は1以上の整数で指定してください。"),
  }),
  z.object({
    action: z.literal("reorder"),
    expectedTitles: z.array(themeTitleSchema).max(12).optional(),
    teamId: z.string().min(1, "チームを指定してください。"),
    positions: z
      .array(z.number().int().positive("順番は1以上の整数で指定してください。"))
      .min(1, "並び順を指定してください。"),
  }),
  z.object({
    action: z.literal("import_csv"),
    csv: z
      .string()
      .min(1, "CSVデータを指定してください。")
      .max(500_000, "CSVデータが大きすぎます。"),
  }),
]);
