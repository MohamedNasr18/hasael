import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { FarmType } from '../../../generated/prisma/enums.js';
import { trim } from '../../../common/transformers/trim.js';

export const DEFAULT_FARMS_PAGE_SIZE = 20;
export const MAX_FARMS_PAGE_SIZE = 100;

/**
 * Query parameters for `GET /farms`.
 *
 * All farms are visible to any authenticated user; `ownerId` narrows the list
 * to a single owner (for example, the current user's own farms).
 */
export class QueryFarmsDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_FARMS_PAGE_SIZE)
  limit: number = DEFAULT_FARMS_PAGE_SIZE;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  search?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @IsEnum(FarmType)
  farmType?: FarmType;

  @ValidateIf((_obj, value) => value !== undefined)
  @IsUUID()
  ownerId?: string;
}
