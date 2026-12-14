import { Transform } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsIn,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  ServiceListingCategory,
  ServicePricingModel,
} from '../../../generated/prisma/enums.js';
import { trim, trimArray } from '../../../common/transformers/trim.js';
import { POSITIVE_DECIMAL_PATTERN } from '../../../common/validation/decimal.js';
import { SERVICE_COVERAGE_AREAS } from './service-listing-validation.js';

export class UpdateServiceListingDto {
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
  @IsEnum(ServiceListingCategory)
  category?: ServiceListingCategory;

  @ValidateIf((_obj, value) => value !== undefined)
  @IsEnum(ServicePricingModel)
  pricingModel?: ServicePricingModel;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MaxLength(16)
  @Matches(POSITIVE_DECIMAL_PATTERN)
  price?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @IsIn(['EGP'])
  currency?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trimArray)
  @IsArray()
  @IsIn(SERVICE_COVERAGE_AREAS, { each: true })
  coverageAreas?: string[];
}
