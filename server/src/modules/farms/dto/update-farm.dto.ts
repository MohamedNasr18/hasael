import { Transform, Type } from 'class-transformer';
import { IntersectionType } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsNumber,
  IsPositive,
  IsString,
  Max,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { FarmType } from '../../../generated/prisma/enums.js';
import { trim, trimArray } from '../../../common/transformers/trim.js';
import { FarmFinanceDto } from './farm-finance.dto.js';
import { FarmLocationDto } from './farm-location.dto.js';

const MAX_SIZE_IN_HECTARES = 99_999_999.99;

/**
 * Partial update. Omitted fields are unchanged and empty strings are invalid.
 * Only optional information can be cleared with `null`: `description`, the
 * four finance amounts and the coordinate pair. Required farm information
 * (name, type, city, address, size, status, crops) rejects `null`.
 */
export class UpdateFarmDto extends IntersectionType(
  FarmFinanceDto,
  FarmLocationDto,
) {
  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  /** Optional: `null` clears it. */
  @ValidateIf((_obj, value) => value !== undefined && value !== null)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  description?: string | null;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  country?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  city?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  address?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(MAX_SIZE_IN_HECTARES)
  sizeInHectares?: number;

  @ValidateIf((_obj, value) => value !== undefined)
  @IsEnum(FarmType)
  farmType?: FarmType;

  /** Visibility: submit a draft by sending `true`. */
  @ValidateIf((_obj, value) => value !== undefined)
  @IsBoolean()
  published?: boolean;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trimArray)
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(2048, { each: true })
  images?: string[];
}
