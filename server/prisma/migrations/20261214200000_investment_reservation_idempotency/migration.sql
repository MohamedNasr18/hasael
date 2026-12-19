ALTER TABLE "investments" ADD COLUMN "idempotencyKey" VARCHAR(128);

CREATE UNIQUE INDEX "investments_investorId_idempotencyKey_key"
    ON "investments"("investorId", "idempotencyKey");
