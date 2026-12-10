-- CreateEnum
CREATE TYPE "InvestmentStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'OPEN', 'FULLY_SUBSCRIBED', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ReturnType" AS ENUM ('CASH', 'CROPS', 'MIXED');

-- CreateEnum
CREATE TYPE "ReturnBasis" AS ENUM ('PROFIT_SHARE');

-- CreateEnum
CREATE TYPE "PayoutFrequency" AS ENUM ('MONTHLY', 'QUARTERLY', 'SEMI_ANNUAL', 'ANNUAL', 'AT_HARVEST', 'AT_MATURITY');

-- CreateEnum
CREATE TYPE "YieldUnit" AS ENUM ('KG', 'TON', 'QUINTAL');

-- CreateTable
CREATE TABLE "investment_opportunities" (
    "id" UUID NOT NULL,
    "farmId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" "InvestmentStatus" NOT NULL DEFAULT 'DRAFT',
    "currency" VARCHAR(3) NOT NULL DEFAULT 'EGP',
    "landValue" DECIMAL(15,2) NOT NULL,
    "valuationDate" TIMESTAMP(3),
    "totalUnits" INTEGER NOT NULL,
    "unitPrice" DECIMAL(15,2) NOT NULL,
    "minUnitsPerInvestor" INTEGER NOT NULL DEFAULT 1,
    "maxUnitsPerInvestor" INTEGER,
    "committedUnits" INTEGER NOT NULL DEFAULT 0,
    "minFundingTarget" DECIMAL(15,2),
    "returnType" "ReturnType" NOT NULL,
    "returnBasis" "ReturnBasis",
    "profitSharePercentage" DECIMAL(5,2),
    "payoutFrequency" "PayoutFrequency",
    "cropName" TEXT,
    "expectedYieldPerUnit" DECIMAL(12,2),
    "yieldUnit" "YieldUnit",
    "harvestSeason" TEXT,
    "returnNotes" TEXT,
    "investmentDeadline" TIMESTAMP(3),
    "startDate" TIMESTAMP(3),
    "endDate" TIMESTAMP(3),
    "expectedHarvestDate" TIMESTAMP(3),
    "termsAndConditions" TEXT,
    "reviewedById" UUID,
    "reviewedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "publishedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "investment_opportunities_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "investment_opportunities_total_units_check" CHECK ("totalUnits" > 0),
    CONSTRAINT "investment_opportunities_unit_price_check" CHECK ("unitPrice" > 0),
    CONSTRAINT "investment_opportunities_min_units_check" CHECK ("minUnitsPerInvestor" >= 1),
    CONSTRAINT "investment_opportunities_min_units_total_check" CHECK ("minUnitsPerInvestor" <= "totalUnits"),
    CONSTRAINT "investment_opportunities_committed_units_check" CHECK ("committedUnits" >= 0 AND "committedUnits" <= "totalUnits")
);

-- CreateIndex
CREATE INDEX "investment_opportunities_farmId_idx" ON "investment_opportunities"("farmId");

-- CreateIndex
CREATE INDEX "investment_opportunities_status_idx" ON "investment_opportunities"("status");

-- Only one OPEN round per farm at a time.
CREATE UNIQUE INDEX "investment_opportunities_one_open_per_farm" ON "investment_opportunities"("farmId") WHERE "status" = 'OPEN';

-- AddForeignKey
ALTER TABLE "investment_opportunities" ADD CONSTRAINT "investment_opportunities_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "farms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investment_opportunities" ADD CONSTRAINT "investment_opportunities_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
