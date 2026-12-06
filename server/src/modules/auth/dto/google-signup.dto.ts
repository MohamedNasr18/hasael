import { IsEnum, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { Role } from '../../../generated/prisma/enums.js';

export class GoogleSignupDto {
  @IsString()
  @IsNotEmpty()
  idToken: string;

  /**
   * Only used when the Google sign-in creates a new account.
   * Existing accounts keep their current role.
   */
  @IsOptional()
  @IsEnum(Role)
  role?: Role;
}
