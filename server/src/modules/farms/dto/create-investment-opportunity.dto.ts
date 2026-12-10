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
 * Creates an investment round on a farm. It always starts as DRAFT, so only
 * the structural/financial baseline is required. Conditional return terms and
 * date consistency are validated later by the submit endpoint.
 *
 * All money and percentage fields are decimal STRINGS.
 */
export class CreateInvestmentOpportunityDto {
  /**
   * Human-readable round title.
   * @example "Series A - Wheat Expansion"
   */
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  title!: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  description?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @IsIn(['EGP'])
  currency?: string;

  /**
   * Total value of the land in EGP.
   * @example "2500000.00"
   */
  @Transform(trim)
  @IsString()
  @MaxLength(16)
  @Matches(POSITIVE_DECIMAL_PATTERN)
  landValue!: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @Type(() => Date)
  @IsDate()
  valuationDate?: Date;

  /**
   * Number of equal financial shares offered.
   * @example 1000
   */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  totalUnits!: number;

  /**
   * Price of one unit in EGP.
   * @example "2500.00"
   */
  @Transform(trim)
  @IsString()
  @MaxLength(16)
  @Matches(POSITIVE_DECIMAL_PATTERN)
  unitPrice!: string;

  /**
   * Minimum units a single investor must buy.
   * @example 1
   */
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

  /**
   * CASH, CROPS or MIXED.
   * @example "CASH"
   */
  @IsEnum(ReturnType)
  returnType!: ReturnType;

  @ValidateIf((_obj, value) => value !== undefined)
  @IsEnum(ReturnBasis)
  returnBasis?: ReturnBasis;

  /**
   * Share of profit paid to investors, as a percentage.
   * @example "20.00"
   */
  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MaxLength(6)
  @Matches(PERCENTAGE_PATTERN)
  profitSharePercentage?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @IsEnum(PayoutFrequency)
  payoutFrequency?: PayoutFrequency;

  /**
   * Crop name, required when the return includes crops.
   * @example "Wheat"
   */
  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  cropName?: string;

  /**
   * Expected yield per unit, required when the return includes crops.
   * @example "1.50"
   */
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
