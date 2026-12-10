-- AlterTable
ALTER TABLE "farms" ADD COLUMN "nameKey" TEXT;

-- Backfill existing live farms before enforcing uniqueness.
UPDATE "farms" SET "nameKey" = LOWER(TRIM("name")) WHERE "deletedAt" IS NULL;

-- CreateIndex
CREATE UNIQUE INDEX "farms_nameKey_key" ON "farms"("nameKey");
