import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsString,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  ServiceListingCategory,
  ServicePricingModel,
} from '../../../generated/prisma/enums.js';
import { trim } from '../../../common/transformers/trim.js';
import { SERVICE_COVERAGE_AREAS } from './service-listing-validation.js';

export const DEFAULT_SERVICE_LISTINGS_PAGE_SIZE = 20;
export const MAX_SERVICE_LISTINGS_PAGE_SIZE = 100;

export class QueryServiceListingsDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_SERVICE_LISTINGS_PAGE_SIZE)
  limit: number = DEFAULT_SERVICE_LISTINGS_PAGE_SIZE;

  @ValidateIf((_obj, value) => value !== undefined)
  @IsEnum(ServiceListingCategory)
  category?: ServiceListingCategory;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @IsIn(SERVICE_COVERAGE_AREAS)
  coverageArea?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @IsEnum(ServicePricingModel)
  pricingModel?: ServicePricingModel;
}
