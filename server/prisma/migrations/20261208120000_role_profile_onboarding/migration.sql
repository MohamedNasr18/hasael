-- CreateEnum
CREATE TYPE "InvestmentExperience" AS ENUM ('BEGINNER', 'INTERMEDIATE', 'EXPERIENCED');

-- CreateEnum
CREATE TYPE "AgriculturalInterest" AS ENUM ('CROPS', 'LIVESTOCK', 'HORTICULTURE', 'GREENHOUSES', 'IRRIGATION', 'AGRI_TECH', 'SUSTAINABILITY', 'EXPORT', 'OTHER');

-- CreateEnum
CREATE TYPE "AgriculturalExpertise" AS ENUM ('CROP_FARMING', 'LIVESTOCK_FARMING', 'HORTICULTURE', 'AQUACULTURE', 'AGRIBUSINESS', 'FARM_MANAGEMENT', 'IRRIGATION', 'SOIL_SCIENCE', 'PEST_CONTROL', 'MACHINERY', 'OTHER');

-- CreateEnum
CREATE TYPE "ServiceExpertise" AS ENUM ('IRRIGATION', 'SOIL_TESTING', 'CROP_CONSULTING', 'VETERINARY', 'EQUIPMENT_MAINTENANCE', 'LOGISTICS', 'FINANCE', 'MARKETING', 'TECHNOLOGY', 'OTHER');

-- Preserve the existing free-text value by moving it to the new goals field.
ALTER TABLE "investor_profiles" RENAME COLUMN "investmentExperience" TO "investmentGoals";

-- AlterTable
ALTER TABLE "investor_profiles" ADD COLUMN "country" TEXT,
ADD COLUMN "city" TEXT,
ADD COLUMN "investmentExperience" "InvestmentExperience",
ADD COLUMN "agriculturalInterests" "AgriculturalInterest"[] NOT NULL DEFAULT ARRAY[]::"AgriculturalInterest"[],
ADD COLUMN "isCompleted" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "farm_owner_profiles" RENAME COLUMN "agriculturalExperience" TO "professionalBackground";

-- AlterTable
ALTER TABLE "farm_owner_profiles" ADD COLUMN "country" TEXT,
ADD COLUMN "city" TEXT,
ADD COLUMN "yearsOfExperience" INTEGER,
ADD COLUMN "agriculturalExpertise" "AgriculturalExpertise"[] NOT NULL DEFAULT ARRAY[]::"AgriculturalExpertise"[],
ADD COLUMN "isCompleted" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "service_provider_profiles" RENAME COLUMN "description" TO "professionalBackground";

-- AlterTable
ALTER TABLE "service_provider_profiles" ADD COLUMN "country" TEXT,
ADD COLUMN "city" TEXT,
ADD COLUMN "yearsOfExperience" INTEGER,
ADD COLUMN "areasOfExpertise" "ServiceExpertise"[] NOT NULL DEFAULT ARRAY[]::"ServiceExpertise"[],
ADD COLUMN "isCompleted" BOOLEAN NOT NULL DEFAULT false;
