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
import { ServiceExpertise } from '../../../generated/prisma/enums.js';
import { trim, trimArray, UpdateProfileDto } from './update-profile.dto.js';

export class UpdateServiceProviderProfileDto extends UpdateProfileDto {
  @ValidateIf((_obj, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(80)
  yearsOfExperience?: number;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trimArray)
  @IsArray()
  @ArrayMaxSize(20)
  @IsEnum(ServiceExpertise, { each: true })
  areasOfExpertise?: ServiceExpertise[];

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  professionalBackground?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  businessName?: string;
}
