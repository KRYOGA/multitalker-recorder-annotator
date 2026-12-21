-- AlterTable
ALTER TABLE "Recording" ADD COLUMN     "supervisorIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ALTER COLUMN "beforeBufferMinutes" SET DEFAULT 0,
ALTER COLUMN "afterBufferMinutes" SET DEFAULT 0;

-- CreateTable
CREATE TABLE "Project" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "name" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endExclusive" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Topic" (
    "recordingId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,

    CONSTRAINT "Topic_pkey" PRIMARY KEY ("recordingId")
);

-- CreateTable
CREATE TABLE "Attempt" (
    "id" TEXT NOT NULL,
    "recordingId" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "speakerIds" TEXT[],
    "success" BOOLEAN NOT NULL,
    "memo" TEXT NOT NULL,

    CONSTRAINT "Attempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Topic_title_key" ON "Topic"("title");

-- CreateIndex
CREATE UNIQUE INDEX "Attempt_recordingId_startAt_key" ON "Attempt"("recordingId", "startAt");

-- AddForeignKey
ALTER TABLE "Topic" ADD CONSTRAINT "Topic_recordingId_fkey" FOREIGN KEY ("recordingId") REFERENCES "Recording"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attempt" ADD CONSTRAINT "Attempt_recordingId_fkey" FOREIGN KEY ("recordingId") REFERENCES "Recording"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

