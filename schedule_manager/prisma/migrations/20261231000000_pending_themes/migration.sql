CREATE TABLE "PendingTheme" (
  "teamId" TEXT NOT NULL REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "position" INTEGER NOT NULL CHECK ("position" BETWEEN 1 AND 12),
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "createdById" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  PRIMARY KEY ("teamId", "position")
);
CREATE UNIQUE INDEX "PendingTheme_title_key" ON "PendingTheme"("title");
