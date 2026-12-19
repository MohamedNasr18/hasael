import { Transform } from 'class-transformer';
import {
  IsString,
  MaxLength,
  Matches,
  MinLength,
  ValidateIf,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class UpdateUserDto {
  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  fullName?: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @ValidateIf((_obj, value) => value !== undefined && value !== null)
  @IsString()
  @Matches(/^\+[1-9][0-9]{1,14}$/, {
    message:
      'phone must be in international format (for example, +12025550123)',
  })
  phone?: string | null;
}
