-- CreateEnum
CREATE TYPE "ServiceListingCategory" AS ENUM ('IRRIGATION', 'HARVESTING', 'EQUIPMENT_RENTAL', 'AGRONOMY_CONSULTING', 'SOIL_TESTING', 'PEST_CONTROL', 'TRANSPORT', 'STORAGE', 'OTHER');

-- CreateEnum
CREATE TYPE "ServicePricingModel" AS ENUM ('FIXED', 'PER_HOUR', 'PER_DAY', 'PER_HECTARE', 'QUOTE');

-- CreateEnum
CREATE TYPE "ServiceListingStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'ACTIVE', 'PAUSED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ServiceRequestStatus" AS ENUM ('REQUESTED', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'IN_PROGRESS', 'COMPLETED');

-- CreateTable
CREATE TABLE "service_listings" (
    "id" UUID NOT NULL,
    "providerId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "category" "ServiceListingCategory",
    "pricingModel" "ServicePricingModel",
    "price" DECIMAL(15,2),
    "currency" VARCHAR(3) NOT NULL DEFAULT 'EGP',
    "coverageAreas" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "ServiceListingStatus" NOT NULL DEFAULT 'DRAFT',
    "reviewedById" UUID,
    "reviewedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_listings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "service_listings_price_check" CHECK ("price" IS NULL OR "price" > 0)
);

-- CreateTable
CREATE TABLE "service_requests" (
    "id" UUID NOT NULL,
    "listingId" UUID NOT NULL,
    "farmId" UUID NOT NULL,
    "requesterId" UUID NOT NULL,
    "providerId" UUID NOT NULL,
    "message" TEXT,
    "preferredStartDate" TIMESTAMP(3),
    "quantity" DECIMAL(12,2),
    "priceSnapshot" DECIMAL(15,2),
    "pricingModelSnapshot" "ServicePricingModel" NOT NULL,
    "estimatedTotal" DECIMAL(15,2),
    "status" "ServiceRequestStatus" NOT NULL DEFAULT 'REQUESTED',
    "rejectionReason" TEXT,
    "respondedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "service_requests_quantity_check" CHECK ("quantity" IS NULL OR "quantity" > 0),
    CONSTRAINT "service_requests_price_snapshot_check" CHECK ("priceSnapshot" IS NULL OR "priceSnapshot" > 0),
    CONSTRAINT "service_requests_estimated_total_check" CHECK ("estimatedTotal" IS NULL OR "estimatedTotal" > 0)
);

-- CreateIndex
CREATE INDEX "service_listings_providerId_idx" ON "service_listings"("providerId");

-- CreateIndex
CREATE INDEX "service_listings_status_category_idx" ON "service_listings"("status", "category");

-- CreateIndex
CREATE INDEX "service_requests_listingId_status_idx" ON "service_requests"("listingId", "status");

-- CreateIndex
CREATE INDEX "service_requests_requesterId_idx" ON "service_requests"("requesterId");

-- CreateIndex
CREATE INDEX "service_requests_providerId_status_idx" ON "service_requests"("providerId", "status");

-- Only one active request per listing, farm and requester at a time.
CREATE UNIQUE INDEX "service_requests_one_active_per_listing_farm_requester" ON "service_requests"("listingId", "farmId", "requesterId") WHERE "status" IN ('REQUESTED', 'ACCEPTED', 'IN_PROGRESS');

-- AddForeignKey
ALTER TABLE "service_listings" ADD CONSTRAINT "service_listings_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_listings" ADD CONSTRAINT "service_listings_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "service_listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "farms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
