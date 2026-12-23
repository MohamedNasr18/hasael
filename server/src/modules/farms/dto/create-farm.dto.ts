import { Transform, Type } from 'class-transformer';
import { IntersectionType } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsEnum,
  IsNumber,
  IsObject,
  IsPositive,
  IsString,
  Max,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { FarmType } from '../../../generated/prisma/enums.js';
import { trim, trimArray } from '../../../common/transformers/trim.js';
import { CreateInvestmentOpportunityDto } from './create-investment-opportunity.dto.js';
import { FarmFinanceDto } from './farm-finance.dto.js';
import { FarmLocationDto } from './farm-location.dto.js';

const MAX_SIZE_IN_HECTARES = 99_999_999.99;

export class CreateFarmDto extends IntersectionType(
  FarmFinanceDto,
  FarmLocationDto,
) {
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  investmentAvailable?: boolean;

  /**
   * Visibility: `true` publishes the farm for everyone immediately, omitted or
   * `false` keeps it as a private draft the owner can submit later.
   */
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  published?: boolean;

  @ValidateIf(
    (dto: CreateFarmDto, value) =>
      dto.investmentAvailable === true || value !== undefined,
  )
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => CreateInvestmentOpportunityDto)
  investment?: CreateInvestmentOpportunityDto;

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
