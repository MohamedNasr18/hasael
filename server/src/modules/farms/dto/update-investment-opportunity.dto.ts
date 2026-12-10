import { Transform, Type } from 'class-transformer';
import {
  IsDate,
  IsEnum,
  IsIn,
  IsInt,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  PayoutFrequency,
  ReturnBasis,
  ReturnType,
  YieldUnit,
} from '../../../generated/prisma/enums.js';
import { trim } from '../../../common/transformers/trim.js';
import {
  NON_NEGATIVE_DECIMAL_PATTERN,
  PERCENTAGE_PATTERN,
  POSITIVE_DECIMAL_PATTERN,
} from './investment-opportunity-validation.js';

/**
 * Partial update. Which fields are actually accepted depends on the current
 * status: DRAFT accepts everything, OPEN accepts only `description` and
 * `termsAndConditions` (enforced in the service).
 */
export class UpdateInvestmentOpportunityDto {
  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  title?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  description?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @IsIn(['EGP'])
  currency?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MaxLength(16)
  @Matches(POSITIVE_DECIMAL_PATTERN)
  landValue?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @Type(() => Date)
  @IsDate()
  valuationDate?: Date;

  @ValidateIf((_obj, value) => value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  totalUnits?: number;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MaxLength(16)
  @Matches(POSITIVE_DECIMAL_PATTERN)
  unitPrice?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  minUnitsPerInvestor?: number;

  @ValidateIf((_obj, value) => value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  maxUnitsPerInvestor?: number;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MaxLength(16)
  @Matches(NON_NEGATIVE_DECIMAL_PATTERN)
  minFundingTarget?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @IsEnum(ReturnType)
  returnType?: ReturnType;

  @ValidateIf((_obj, value) => value !== undefined)
  @IsEnum(ReturnBasis)
  returnBasis?: ReturnBasis;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MaxLength(6)
  @Matches(PERCENTAGE_PATTERN)
  profitSharePercentage?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @IsEnum(PayoutFrequency)
  payoutFrequency?: PayoutFrequency;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  cropName?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MaxLength(13)
  @Matches(POSITIVE_DECIMAL_PATTERN)
  expectedYieldPerUnit?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @IsEnum(YieldUnit)
  yieldUnit?: YieldUnit;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  harvestSeason?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  returnNotes?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @Type(() => Date)
  @IsDate()
  investmentDeadline?: Date;

  @ValidateIf((_obj, value) => value !== undefined)
  @Type(() => Date)
  @IsDate()
  startDate?: Date;

  @ValidateIf((_obj, value) => value !== undefined)
  @Type(() => Date)
  @IsDate()
  endDate?: Date;

  @ValidateIf((_obj, value) => value !== undefined)
  @Type(() => Date)
  @IsDate()
  expectedHarvestDate?: Date;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(20000)
  termsAndConditions?: string;
}
