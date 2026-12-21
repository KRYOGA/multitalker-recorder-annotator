-- CreateEnum
CREATE TYPE "AnnotationRole" AS ENUM ('PRIMARY', 'SECOND');

-- CreateEnum
CREATE TYPE "AnnotationStatus" AS ENUM ('ASSIGNED', 'IN_PROGRESS', 'DONE', 'CANCELLED');

-- CreateTable
CREATE TABLE "AnnotationAssignment" (
    "id" TEXT NOT NULL,
    "recordingId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "AnnotationRole" NOT NULL,
    "status" "AnnotationStatus" NOT NULL DEFAULT 'ASSIGNED',
    "pilotId" TEXT,
    "tasks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "dueAt" TIMESTAMP(3),
    "segments" INTEGER NOT NULL DEFAULT 0,
    "done" INTEGER NOT NULL DEFAULT 0,
    "minutes" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "rev" INTEGER NOT NULL DEFAULT 0,
    "progressAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AnnotationAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AnnotationAssignment_recordingId_idx" ON "AnnotationAssignment"("recordingId");

-- CreateIndex
CREATE INDEX "AnnotationAssignment_userId_idx" ON "AnnotationAssignment"("userId");

-- AddForeignKey
ALTER TABLE "AnnotationAssignment" ADD CONSTRAINT "AnnotationAssignment_recordingId_fkey" FOREIGN KEY ("recordingId") REFERENCES "Recording"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnnotationAssignment" ADD CONSTRAINT "AnnotationAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnnotationAssignment" ADD CONSTRAINT "AnnotationAssignment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

