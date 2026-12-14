import { Transform, Type } from 'class-transformer';
import {
  IsDate,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { trim } from '../../../common/transformers/trim.js';
import { POSITIVE_DECIMAL_PATTERN } from '../../../common/validation/decimal.js';

export class CreateServiceRequestDto {
  @IsUUID()
  farmId!: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  message?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @Type(() => Date)
  @IsDate()
  preferredStartDate?: Date;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MaxLength(16)
  @Matches(POSITIVE_DECIMAL_PATTERN)
  quantity?: string;
}
