ALTER TABLE "Attempt" ADD COLUMN "localRecordingId" TEXT,
                      ADD COLUMN "durationSeconds" INTEGER,
                      ADD COLUMN "bookingVersion" TEXT;
CREATE UNIQUE INDEX "Attempt_localRecordingId_key" ON "Attempt"("localRecordingId");
