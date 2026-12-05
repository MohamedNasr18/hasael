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

import { Role } from '../../../generated/prisma/enums.js';

export class RegisterDto {
  @IsString()
  @IsNotEmpty()
  fullName: string;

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
  @IsString()
  @IsPhoneNumber('EG', {
    message: 'Phone number must be a valid Egyptian phone number',
  })
  phone: string;

  @IsString()
  @IsOptional()
  avatarUrl: string;
}
