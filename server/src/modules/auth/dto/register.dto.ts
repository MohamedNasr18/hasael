import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
  IsEnum,
  Matches,
  IsPhoneNumber,
  IsUrl,
} from 'class-validator';

import { Transform } from 'class-transformer';
import { Role } from '../../../generated/prisma/enums.js';

export class RegisterDto {
  @IsString()
  @IsNotEmpty()
  fullName: string;

  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  email: string;

  @IsString()
  @IsNotEmpty()
  @MinLength(8)
  password: string;

  @IsString()
  @IsNotEmpty()
  confirmPassword: string;

  @IsOptional()
  @IsEnum(Role)
  role?: Role;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  phone: string;

  @IsString()
  @IsOptional()
  avatarUrl: string;
}
