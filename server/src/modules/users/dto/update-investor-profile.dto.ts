import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { AgriculturalInterest, InvestmentExperience } from '../../../generated/prisma/enums.js';
import { trim, trimArray, UpdateProfileDto } from './update-profile.dto.js';

// Partial updates for the investor profile. Fields about the person only.
export class UpdateInvestorProfileDto extends UpdateProfileDto {
  @ValidateIf((_obj, value) => value !== undefined)
  @IsEnum(InvestmentExperience)
  investmentExperience?: InvestmentExperience;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trimArray)
  @IsArray()
  @ArrayMaxSize(20)
  @IsEnum(AgriculturalInterest, { each: true })
  agriculturalInterests?: AgriculturalInterest[];

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  investmentGoals?: string;
}
