import { expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { checkFixedTeam } from "../team-service";

vi.mock("@/auth", () => ({ isEnvAdminEmail: () => false }));

it("allows filling seven empty teams in order and checks overlap with populated teams", async () => {
  const rosters = ["ABCD", "ABEF", "ACEG", "ADFG", "BCFG", "BDEG", "CDEF"];
  const teams = rosters.map((id) => ({
    id, members: [] as { userId: string }[], _count: { recordings: 0 },
  }));
  const tx = {
    $executeRaw: vi.fn(),
    team: { findMany: async () => teams },
  } as unknown as Prisma.TransactionClient;
  for (const team of teams) {
    await checkFixedTeam(tx, [...team.id], team.id);
    team.members = [...team.id].map((userId) => ({ userId }));
  }
  await expect(checkFixedTeam(tx, [...rosters[0]], rosters[1])).rejects.toThrow("2名");
});
