import { Transform } from 'class-transformer';
import {
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// All fields are optional for PATCH. When a field is provided it must be a
// non-empty string; `null` is rejected so clients use omission instead.
export class UpdateServiceProviderProfileDto {
  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  businessName?: string;

  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  description?: string;
}
