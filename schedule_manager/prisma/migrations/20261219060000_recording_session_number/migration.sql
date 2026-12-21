-- Store each team session's number so deleting a draft never renumbers the others.
ALTER TABLE "Recording" ADD COLUMN "sessionNumber" INTEGER;

-- Keep the numbers existing sessions already show (creation order within each team).
UPDATE "Recording" AS r
SET "sessionNumber" = n.rn
FROM (
  SELECT "id", ROW_NUMBER() OVER (PARTITION BY "teamId" ORDER BY "createdAt", "id") AS rn
  FROM "Recording"
  WHERE "teamId" IS NOT NULL
) AS n
WHERE r."id" = n."id";

CREATE UNIQUE INDEX "Recording_teamId_sessionNumber_key" ON "Recording"("teamId", "sessionNumber");
