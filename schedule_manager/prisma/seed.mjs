import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const DEFAULT_TEAMS = [
  {
    name: "Team A",
    color: "indigo",
    description: "Team A（4名）",
  },
  {
    name: "Team B",
    color: "emerald",
    description: "Team B（4名）",
  },
  {
    name: "Team C",
    color: "amber",
    description: "Team C（4名）",
  },
];

async function main() {
  for (const team of DEFAULT_TEAMS) {
    await prisma.team.upsert({
      where: { name: team.name },
      update: {},
      create: team,
    });
  }

  const count = await prisma.team.count();
  console.log(`Seeded default teams (Team A / Team B / Team C). Total teams: ${count}`);
}

main()
  .catch((err) => {
    console.error("Failed to seed teams:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
