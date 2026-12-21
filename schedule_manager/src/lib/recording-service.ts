import { RecordingStatus } from "@prisma/client";
import { loadContext, options, LEAD } from "./plan";
import { utcToJstDateStr } from "./jst";
import { prisma } from "./prisma";
import type { CandidateSlot } from "./scheduling";

export interface RecordingParticipantSummary {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
  futureAvailabilityCount?: number;
}

export interface GlobalOverlapItem {
  recordingId: string;
  title: string;
}

export interface RecordingTeamRef {
  id: string;
  name: string;
  color: string;
}

export interface RecordingSummaryItem {
  id: string;
  title: string;
  durationMinutes: number;
  beforeBufferMinutes: number;
  afterBufferMinutes: number;
  location: string | null;
  notes: string | null;
  searchStartDate: string | null;
  searchEndDate: string | null;
  status: RecordingStatus;
  calendarSequence: number;
  confirmedStartAt: string | null;
  confirmedEndAt: string | null;
  createdAt: string;
  team: RecordingTeamRef | null;
  participants: RecordingParticipantSummary[];
  completed: boolean;
  candidateCount: number;
  commonWindowCount: number;
  globalOverlaps: GlobalOverlapItem[];
}

export interface AnnotatedCandidateSlot extends CandidateSlot {
  overlappingConfirmedRecordings: GlobalOverlapItem[];
}

export async function getAllRecordingsSummary(): Promise<
  RecordingSummaryItem[]
> {
  const [recordings, ctx] = await Promise.all([
    prisma.recording.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        team: {
          select: { id: true, name: true, color: true },
        },
        participants: {
          orderBy: { assignedAt: "asc" },
          include: {
            user: {
              select: { id: true, name: true, email: true, image: true },
            },
          },
        },
      },
    }),
    loadContext(prisma),
  ]);
  const min = Date.now() + LEAD;
  return recordings.map((rec) => {
    const { commonWindows, candidates } =
      rec.status === "DRAFT"
        ? options(ctx, rec, min)
        : { commonWindows: [], candidates: [] };
    return {
      id: rec.id,
      title: rec.title,
      durationMinutes: rec.durationMinutes,
      beforeBufferMinutes: rec.beforeBufferMinutes,
      afterBufferMinutes: rec.afterBufferMinutes,
      location: rec.location,
      notes: rec.notes,
      searchStartDate: rec.searchStartDate
        ? utcToJstDateStr(rec.searchStartDate)
        : null,
      searchEndDate: rec.searchEndDate
        ? utcToJstDateStr(rec.searchEndDate)
        : null,
      status: rec.status,
      calendarSequence: rec.calendarSequence,
      confirmedStartAt: rec.confirmedStartAt
        ? rec.confirmedStartAt.toISOString()
        : null,
      confirmedEndAt: rec.confirmedEndAt
        ? rec.confirmedEndAt.toISOString()
        : null,
      createdAt: rec.createdAt.toISOString(),
      team: rec.team,
      participants: rec.participants.map((p) => p.user),
      completed: ctx.completed.has(rec.id),
      candidateCount: candidates.length,
      commonWindowCount: commonWindows.length,
      globalOverlaps: [],
    };
  });
}

export async function getRecordingDetailWithCandidates(id: string) {
  const recording = await prisma.recording.findUnique({
    where: { id },
    include: {
      team: {
        select: { id: true, name: true, color: true },
      },
      createdBy: {
        select: { id: true, name: true, email: true },
      },
      participants: {
        orderBy: { assignedAt: "asc" },
        include: {
          user: {
            select: { id: true, name: true, email: true, image: true },
          },
        },
      },
    },
  });

  if (!recording) {
    return null;
  }

  const ctx = await loadContext(prisma, id);
  const now = Date.now();
  const extraction =
    recording.status === "CANCELLED"
      ? { candidates: [], commonWindows: [] }
      : options(ctx, recording, now + LEAD);
  const annotatedCandidates: AnnotatedCandidateSlot[] =
    extraction.candidates.map((slot) => ({
      ...slot,
      overlappingConfirmedRecordings: [],
    }));
  const globalOverlaps: GlobalOverlapItem[] = [];
  return {
    recording: {
      completed: ctx.completed.has(id),
      id: recording.id,
      title: recording.title,
      durationMinutes: recording.durationMinutes,
      beforeBufferMinutes: recording.beforeBufferMinutes,
      afterBufferMinutes: recording.afterBufferMinutes,
      location: recording.location,
      notes: recording.notes,
      searchStartDate: recording.searchStartDate
        ? utcToJstDateStr(recording.searchStartDate)
        : null,
      searchEndDate: recording.searchEndDate
        ? utcToJstDateStr(recording.searchEndDate)
        : null,
      status: recording.status,
      calendarSequence: recording.calendarSequence,
      confirmedStartAt: recording.confirmedStartAt
        ? recording.confirmedStartAt.toISOString()
        : null,
      confirmedEndAt: recording.confirmedEndAt
        ? recording.confirmedEndAt.toISOString()
        : null,
      createdAt: recording.createdAt.toISOString(),
      team: recording.team,
      createdBy: recording.createdBy,
      participants: recording.participants.map((p) => ({
        ...p.user,
        futureAvailabilityCount:
          ctx.free[p.userId]?.filter((a) => a.endMs > now).length ?? 0,
      })),
      globalOverlaps,
    },
    commonWindows: extraction.commonWindows,
    candidates: annotatedCandidates,
  };
}
