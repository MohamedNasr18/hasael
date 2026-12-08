import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { AgriculturalExpertise } from '../../../generated/prisma/enums.js';
import { trim, trimArray, UpdateProfileDto } from './update-profile.dto.js';

// Partial updates for the farm owner profile. Fields about the person only.
export class UpdateFarmOwnerProfileDto extends UpdateProfileDto {
  @ValidateIf((_obj, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(80)
  yearsOfExperience?: number;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trimArray)
  @IsArray()
  @ArrayMaxSize(20)
  @IsEnum(AgriculturalExpertise, { each: true })
  agriculturalExpertise?: AgriculturalExpertise[];

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  professionalBackground?: string;
}
