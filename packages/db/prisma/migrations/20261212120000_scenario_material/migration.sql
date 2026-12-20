-- Leave earlier sessions unversioned. Reconstructing their text from today's catalog would be misleading.
CREATE TABLE "ScenarioMaterial" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "difficulty" "Difficulty" NOT NULL,
    "durationMin" INTEGER NOT NULL,
    "briefMd" TEXT,
    "debriefMd" TEXT,
    "guideMd" TEXT,
    "hintsJson" JSONB NOT NULL,
    "sourcesJson" JSONB NOT NULL,
    "environmentJson" JSONB NOT NULL
);
ALTER TABLE "TrainingSession" ADD COLUMN "materialId" TEXT;
CREATE INDEX "TrainingSession_materialId_idx" ON "TrainingSession"("materialId");
ALTER TABLE "TrainingSession" ADD CONSTRAINT "TrainingSession_materialId_fkey"
    FOREIGN KEY ("materialId") REFERENCES "ScenarioMaterial"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
