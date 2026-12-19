CREATE TYPE "PaymentStatus" AS ENUM ('CREATED','PENDING','PROCESSING','SUCCEEDED','FAILED','CANCELLED','EXPIRED','UNKNOWN');
CREATE TABLE "payments" (
  "id" UUID PRIMARY KEY,
  "investmentId" UUID NOT NULL REFERENCES "investments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "amountMinor" BIGINT NOT NULL CHECK ("amountMinor" > 0),
  "currency" TEXT NOT NULL DEFAULT 'EGP',
  "provider" TEXT NOT NULL DEFAULT 'PAYMOB',
  "integrationId" INTEGER NOT NULL,
  "attempt" INTEGER NOT NULL,
  "status" "PaymentStatus" NOT NULL DEFAULT 'CREATED',
  "providerOrderId" TEXT UNIQUE,
  "providerIntentionId" TEXT UNIQUE,
  "transactionId" TEXT UNIQUE,
  "verifiedAt" TIMESTAMP(3),
  "reconciliation" TEXT,
  "reviewNote" TEXT,
  "history" JSONB NOT NULL DEFAULT '[]',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  UNIQUE ("investmentId", "attempt")
);
CREATE INDEX "payments_status_idx" ON "payments"("status");
CREATE UNIQUE INDEX "payments_one_unresolved" ON "payments"("investmentId") WHERE "status" IN ('CREATED','PENDING','PROCESSING','UNKNOWN');
