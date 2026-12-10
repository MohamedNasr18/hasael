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
 * Creates a farm owned by the authenticated user.
 *
 * `name` and `farmType` are required; every other field is optional. `null`
 * is rejected for optional strings so clients clear a value by omission rules
 * staying identical to the profile DTOs.
 */
export class CreateFarmDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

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

  @IsEnum(FarmType)
  farmType!: FarmType;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trimArray)
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(2048, { each: true })
  images?: string[];
}
