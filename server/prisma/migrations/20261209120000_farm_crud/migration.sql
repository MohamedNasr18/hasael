-- CreateEnum
CREATE TYPE "FarmType" AS ENUM ('CROPS', 'LIVESTOCK', 'HORTICULTURE', 'GREENHOUSES', 'MIXED', 'OTHER');

-- CreateTable
CREATE TABLE "farms" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "country" TEXT,
    "city" TEXT,
    "address" TEXT,
    "sizeInHectares" DECIMAL(10,2),
    "farmType" "FarmType" NOT NULL,
    "images" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "farms_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "farms_ownerId_idx" ON "farms"("ownerId");

-- CreateIndex
CREATE INDEX "farms_deletedAt_idx" ON "farms"("deletedAt");

-- CreateIndex
CREATE INDEX "farms_farmType_idx" ON "farms"("farmType");

-- AddForeignKey
ALTER TABLE "farms" ADD CONSTRAINT "farms_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
