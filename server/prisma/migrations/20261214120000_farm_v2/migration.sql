-- AlterTable
ALTER TABLE "farms" ADD COLUMN     "annualOperatingCosts" DECIMAL(16,2),
ADD COLUMN     "annualRevenue" DECIMAL(16,2),
ADD COLUMN     "crops" TEXT,
ADD COLUMN     "currency" VARCHAR(3),
ADD COLUMN     "estimatedValue" DECIMAL(16,2),
ADD COLUMN     "landPrice" DECIMAL(16,2),
ADD COLUMN     "status" TEXT;

-- CreateTable
CREATE TABLE "farm_images" (
    "id" UUID NOT NULL,
    "farmId" UUID NOT NULL,
    "publicId" TEXT NOT NULL,
    "secureUrl" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "isCover" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "farm_images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "photo_cleanup" (
    "publicId" TEXT NOT NULL,
    "due" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "photo_cleanup_pkey" PRIMARY KEY ("publicId")
);

-- CreateIndex
CREATE UNIQUE INDEX "farm_images_publicId_key" ON "farm_images"("publicId");

-- CreateIndex
CREATE INDEX "farm_images_farmId_sortOrder_idx" ON "farm_images"("farmId", "sortOrder");

-- CreateIndex
CREATE INDEX "photo_cleanup_due_idx" ON "photo_cleanup"("due");

-- AddForeignKey
ALTER TABLE "farm_images" ADD CONSTRAINT "farm_images_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "farms"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE UNIQUE INDEX "farm_one_cover" ON "farm_images" ("farmId") WHERE "isCover";
CREATE FUNCTION queue_farm_photo_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO photo_cleanup ("publicId",due) VALUES (OLD."publicId",CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING;
 RETURN OLD;
END;
$$;
CREATE TRIGGER cleanup_deleted_photo AFTER DELETE ON farm_images FOR EACH ROW EXECUTE FUNCTION queue_farm_photo_cleanup();
