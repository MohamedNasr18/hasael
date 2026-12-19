import { Transform } from 'class-transformer';
import {
  IsIn,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
  MinLength,
} from 'class-validator';
import { POSITIVE_DECIMAL_PATTERN } from './investment-opportunity-validation.js';
import { trim } from '../../../common/transformers/trim.js';
/**
 * Optional financial information and required descriptive state.
 *
 * Clearing semantics (PATCH): omitted = unchanged; `null` clears one of the
 * four amounts; empty strings are invalid. `status` and `crops` are required
 * by the farm form, so they accept neither `null` nor an empty string.
 * `currency` is derived by the service from whether any amount remains.
 */
export class FarmFinanceDto {
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsString()
  @Matches(POSITIVE_DECIMAL_PATTERN)
  @Matches(/^\d{1,14}(?:\.\d{1,2})?$/)
  estimatedValue?: string | null;
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsString()
  @Matches(POSITIVE_DECIMAL_PATTERN)
  @Matches(/^\d{1,14}(?:\.\d{1,2})?$/)
  landPrice?: string | null;
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsString()
  @Matches(POSITIVE_DECIMAL_PATTERN)
  @Matches(/^\d{1,14}(?:\.\d{1,2})?$/)
  annualOperatingCosts?: string | null;
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsString()
  @Matches(POSITIVE_DECIMAL_PATTERN)
  @Matches(/^\d{1,14}(?:\.\d{1,2})?$/)
  annualRevenue?: string | null;
  @ValidateIf((_, v) => v !== undefined) @IsIn(['EGP']) currency?: string;
  @ValidateIf((_, v) => v !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  status?: string;
  @ValidateIf((_, v) => v !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  crops?: string;
}
export const FARM_AMOUNTS = [
  'estimatedValue',
  'landPrice',
  'annualOperatingCosts',
  'annualRevenue',
] as const;

export function farmFields(dto: FarmFinanceDto) {
  const fields: Partial<FarmFinanceDto> = {};
  for (const key of [
    'estimatedValue',
    'landPrice',
    'annualOperatingCosts',
    'annualRevenue',
    'currency',
    'status',
    'crops',
  ] as const) {
    if (dto[key] !== undefined)
      (fields as Record<string, unknown>)[key] = dto[key];
  }
  return fields;
}
