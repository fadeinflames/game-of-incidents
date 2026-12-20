CREATE TABLE "WarmupAttempt" (
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "submissionId" TEXT NOT NULL,
  "taskId" TEXT NOT NULL,
  "variant" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "step" INTEGER NOT NULL,
  "selected" TEXT[] NOT NULL,
  "correct" BOOLEAN NOT NULL,
  "independent" BOOLEAN NOT NULL,
  "review" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WarmupAttempt_pkey" PRIMARY KEY ("userId", "submissionId")
);
CREATE UNIQUE INDEX "WarmupAttempt_userId_taskId_step_key" ON "WarmupAttempt"("userId", "taskId", "step");
CREATE INDEX "WarmupAttempt_userId_taskId_revision_variant_idx" ON "WarmupAttempt"("userId", "taskId", "revision", "variant");
