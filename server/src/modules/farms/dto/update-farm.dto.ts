import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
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

/** Upper bound allowed by the DECIMAL(10, 2) database column. */
const MAX_SIZE_IN_HECTARES = 99_999_999.99;

/**
 * Partial farm update. Every field is optional; omitted fields are unchanged.
 * `null` is rejected so a client can never accidentally blank a column.
 */
export class UpdateFarmDto {
  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  description?: string;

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

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trimArray)
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(2048, { each: true })
  images?: string[];
}
