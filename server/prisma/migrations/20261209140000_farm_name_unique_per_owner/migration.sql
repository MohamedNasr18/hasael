-- Uniqueness is per owner, not global: two different owners may reuse a name.
-- DropIndex
DROP INDEX "farms_ownerId_idx";

-- DropIndex
DROP INDEX "farms_nameKey_key";

-- CreateIndex
CREATE UNIQUE INDEX "farms_ownerId_nameKey_key" ON "farms"("ownerId", "nameKey");
