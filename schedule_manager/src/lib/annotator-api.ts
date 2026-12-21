import { timingSafeEqual } from "node:crypto";
import {
  type AnnotationAssignment,
  type Prisma,
  RecordingStatus,
  UserRole,
} from "@prisma/client";
import { NextResponse } from "next/server";

// Server-to-server API for the annotator (human-ai-lab/multitalker-annotator).
// Its own bearer token, never the recorder's or the sign-in secret.
export function requireAnnotatorApi(request: Request) {
  const key = process.env.ANNOTATOR_API_TOKEN;
  const value = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from("Bearer " + key);
  if (
    !key ||
    key.length < 32 ||
    key === process.env.RECORDER_API_TOKEN ||
    key === process.env.ANNOTATOR_AUTH_SECRET ||
    value.length !== expected.length ||
    !timingSafeEqual(value, expected)
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
}

export const ASSIGNABLE_ROLES: UserRole[] = [UserRole.ANNOTATOR, UserRole.ADMIN];

/** The shape the annotator reads (tools/schedule_client.py). */
export function toAnnotatorAssignment(a: AnnotationAssignment) {
  return {
    id: a.id,
    sessionId: a.recordingId,
    userId: a.userId,
    role: a.role,
    status: a.status,
    ...(a.pilotId ? { pilotId: a.pilotId } : {}),
    ...(a.tasks.length ? { tasks: a.tasks } : {}),
    ...(a.dueAt ? { dueAt: a.dueAt.toISOString() } : {}),
  };
}

export class AssignmentRuleError extends Error {}

type NewAssignment = {
  recordingId: string;
  userId: string;
  role: "PRIMARY" | "SECOND";
  pilotId?: string;
  tasks?: string[];
  dueAt?: string;
};

/**
 * Creates an assignment after checking the rules the annotator also enforces:
 * a speaker of the recording cannot annotate it, and each active role has one
 * person, so the SECOND annotator always differs from the PRIMARY one.
 */
export async function createAssignment(
  tx: Prisma.TransactionClient,
  data: NewAssignment,
  createdById: string,
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(742017)`;
  const recording = await tx.recording.findUnique({
    where: { id: data.recordingId },
    include: {
      participants: { select: { userId: true } },
      attempts: { select: { speakerIds: true } },
      annotations: { where: { status: { not: "CANCELLED" } } },
    },
  });
  if (!recording || recording.status === RecordingStatus.CANCELLED)
    throw new AssignmentRuleError("セッションが見つかりません。");
  const user = await tx.user.findUnique({ where: { id: data.userId } });
  if (!user || !ASSIGNABLE_ROLES.includes(user.role))
    throw new AssignmentRuleError("アノテーターまたは管理者のロールを持つ人を選んでください。");
  const speakers = new Set([
    ...recording.participants.map((p) => p.userId),
    ...recording.attempts.flatMap((a) => a.speakerIds),
  ]);
  if (speakers.has(user.id))
    throw new AssignmentRuleError("このセッションの話者は、そのセッションのアノテーションを担当できません。");
  if (recording.annotations.some((a) => a.role === data.role))
    throw new AssignmentRuleError("この役割はすでに割り当て済みです。先に取り消してください。");
  if (recording.annotations.some((a) => a.userId === user.id))
    throw new AssignmentRuleError("2人目のアノテーターは1人目と別の人にしてください。");
  return tx.annotationAssignment.create({
    data: {
      recordingId: recording.id,
      userId: user.id,
      role: data.role,
      pilotId: data.pilotId || null,
      tasks: data.tasks ?? [],
      dueAt: data.dueAt ? new Date(data.dueAt) : null,
      createdById,
    },
  });
}
