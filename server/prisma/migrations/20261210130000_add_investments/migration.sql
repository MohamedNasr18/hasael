-- CreateEnum
CREATE TYPE "InvestmentState" AS ENUM ('PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED', 'EXPIRED', 'REFUNDED');

-- CreateTable
CREATE TABLE "investments" (
    "id" UUID NOT NULL,
    "opportunityId" UUID NOT NULL,
    "investorId" UUID NOT NULL,
    "units" INTEGER NOT NULL,
    "unitPriceSnapshot" DECIMAL(15,2) NOT NULL,
    "amount" DECIMAL(15,2) NOT NULL,
    "status" "InvestmentState" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "reservedUntil" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "refundedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "investments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "investments_units_check" CHECK ("units" > 0),
    CONSTRAINT "investments_amount_check" CHECK ("amount" > 0)
);

-- CreateIndex
CREATE INDEX "investments_opportunityId_status_idx" ON "investments"("opportunityId", "status");

-- CreateIndex
CREATE INDEX "investments_investorId_idx" ON "investments"("investorId");

-- AddForeignKey
ALTER TABLE "investments" ADD CONSTRAINT "investments_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "investment_opportunities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investments" ADD CONSTRAINT "investments_investorId_fkey" FOREIGN KEY ("investorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
