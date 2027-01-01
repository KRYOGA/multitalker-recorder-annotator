-- CreateTable
CREATE TABLE "SpeakerReview" (
    "id" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "submittedAt" TIMESTAMP(3),

    CONSTRAINT "SpeakerReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewSegment" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "startMs" INTEGER NOT NULL,
    "endMs" INTEGER NOT NULL,
    "asrText" TEXT NOT NULL,
    "correctedText" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "audio" BYTEA NOT NULL,

    CONSTRAINT "ReviewSegment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SpeakerReview_userId_attemptId_key" ON "SpeakerReview"("userId", "attemptId");

-- CreateIndex
CREATE INDEX "ReviewSegment_reviewId_startMs_idx" ON "ReviewSegment"("reviewId", "startMs");

-- AddForeignKey
ALTER TABLE "SpeakerReview" ADD CONSTRAINT "SpeakerReview_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "Attempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpeakerReview" ADD CONSTRAINT "SpeakerReview_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewSegment" ADD CONSTRAINT "ReviewSegment_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "SpeakerReview"("id") ON DELETE CASCADE ON UPDATE CASCADE;
