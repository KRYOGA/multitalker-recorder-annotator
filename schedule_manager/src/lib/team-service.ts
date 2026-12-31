import { Prisma, UserRole } from "@prisma/client";
import { isEnvAdminEmail } from "@/auth";
import { prisma } from "./prisma";

export interface TeamMemberItem {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
  role: UserRole;
  hasLoggedIn: boolean;
  futureAvailabilityCount: number;
}

export interface TeamSummaryItem {
  id: string;
  name: string;
  color: string;
  description: string | null;
  recordingCount: number;
  members: TeamMemberItem[];
}

export async function getAllTeamsSummary(): Promise<TeamSummaryItem[]> {
  const now = new Date();
  const teams = await prisma.team.findMany({
    orderBy: { name: "asc" },
    include: {
      _count: { select: { recordings: true } },
      members: {
        orderBy: { addedAt: "asc" },
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              image: true,
              role: true,
              _count: {
                select: {
                  accounts: true,
                },
              },
              availabilities: {
                where: { endAt: { gt: now } },
                select: { id: true },
              },
            },
          },
        },
      },
    },
  });

  return teams.map((team) => ({
    id: team.id,
    name: team.name,
    color: team.color,
    description: team.description,
    recordingCount: team._count.recordings,
    members: team.members.map((m) => ({
      id: m.user.id,
      name: m.user.name,
      email: m.user.email,
      image: m.user.image,
      role: m.user.role,
      hasLoggedIn: m.user._count.accounts > 0,
      futureAvailabilityCount: m.user.availabilities.length,
    })),
  }));
}

/**
 * Resolves existing memberIds + invited (possibly pre-registered) email entries
 * into a deduplicated list of User IDs inside a Prisma transaction.
 */
export async function resolveTeamMemberIds(
  tx: Prisma.TransactionClient,
  memberIds: string[],
  inviteMembers: { email: string; name?: string | null }[],
): Promise<string[]> {
  if (memberIds.length > 0) {
    const existing = await tx.user.findMany({
      where: { id: { in: memberIds } },
      select: { id: true },
    });
    if (existing.length !== memberIds.length) {
      throw new Error("存在しないメンバーが含まれています。");
    }
  }

  const resolvedIds = new Set<string>(memberIds);

  for (const invite of inviteMembers) {
    const normalizedEmail = invite.email.trim().toLowerCase();
    const found = await tx.user.findFirst({
      where: { email: { equals: normalizedEmail, mode: "insensitive" } },
      select: { id: true, name: true },
    });

    if (found) {
      if (!found.name && invite.name) {
        await tx.user.update({
          where: { id: found.id },
          data: { name: invite.name },
        });
      }
      resolvedIds.add(found.id);
    } else {
      const created = await tx.user.create({
        data: {
          email: normalizedEmail,
          name: invite.name || null,
          role: isEnvAdminEmail(normalizedEmail)
            ? UserRole.ADMIN
            : UserRole.PARTICIPANT,
        },
        select: { id: true },
      });
      resolvedIds.add(created.id);
    }
  }

  return Array.from(resolvedIds);
}

export class TeamConstraintError extends Error {}
export async function checkFixedTeam(
  tx: Prisma.TransactionClient,
  ids: string[],
  teamId?: string,
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(742016)`;
  if (ids.length !== 4)
    throw new TeamConstraintError("固定チームは話者4名で登録してください。");
  const teams = await tx.team.findMany({
    include: { members: true, _count: { select: { recordings: true } } },
  });
  const current = teams.find((t) => t.id === teamId);
  if (
    current?._count.recordings &&
    (current.members.length !== 4 ||
      current.members.some((m) => !ids.includes(m.userId)))
  )
    throw new TeamConstraintError(
      "録音が登録されたチームの話者は変更できません。",
    );
  const others = teams.filter((t) => t.id !== teamId);
  if (others.length >= 7)
    throw new TeamConstraintError("登録できるチームは7組までです。");
  // Empty teams reserve their place while the admin enters the roster.
  const sets = others.filter((t) => t.members.length > 0)
    .map((t) => t.members.map((m) => m.userId));
  if (new Set([...sets.flat(), ...ids]).size > 7)
    throw new TeamConstraintError("プロジェクトの話者は7名までです。");
  if (
    sets.some(
      (members) => members.filter((id) => ids.includes(id)).length !== 2,
    )
  )
    throw new TeamConstraintError(
      "既存の各チームと共通する話者が2名ずつになるよう編成してください。",
    );
  if (
    ids.some((id) => sets.filter((members) => members.includes(id)).length >= 4)
  )
    throw new TeamConstraintError("各話者の所属は4チームまでです。");
}
