import {
  Body,
  Controller,
  Post,
  Patch,
  UseGuards,
  Req,
  Res,
  UnauthorizedException,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';

import type { CookieOptions, Response } from 'express';
import { AuthService } from './auth.service.js';
import { RegisterDto } from './dto/register.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { SwitchRoleDto } from './dto/switch-role.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { GoogleSignupDto } from './dto/google-signup.dto.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { PasswordResetService } from './services/password-reset.service.js';
import { parseDurationMs } from '../../common/utils/duration.js';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';

const AUTH_THROTTLE_TTL = Number(process.env.THROTTLE_TTL_MS ?? 60_000);
const AUTH_THROTTLE_LIMIT = Number(process.env.THROTTLE_AUTH_LIMIT ?? 10);
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1_000;

@Controller('auth')
export class AuthController {
  private readonly isProduction: boolean;
  private readonly accessTokenMaxAge: number;

  constructor(
    private readonly authService: AuthService,
    private readonly passwordResetService: PasswordResetService,
    private readonly configService: ConfigService,
  ) {
    this.isProduction =
      this.configService.get<string>('NODE_ENV') === 'production';
    this.accessTokenMaxAge = parseDurationMs(
      this.configService.get<string>('JWT_ACCESS_EXPIRES_IN'),
      15 * 60 * 1_000,
    );
  }

  @Throttle({
    default: {
      limit: Number.isFinite(AUTH_THROTTLE_LIMIT) ? AUTH_THROTTLE_LIMIT : 10,
      ttl: Number.isFinite(AUTH_THROTTLE_TTL) ? AUTH_THROTTLE_TTL : 60_000,
    },
  })
  @Post('register')
  async register(
    @Body() registerDto: RegisterDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.register(registerDto);

    this.setAuthCookies(response, result);

    return {
      message: result.message,
      user: result.user,
    };
  }

  @Throttle({
    default: {
      limit: Number.isFinite(AUTH_THROTTLE_LIMIT) ? AUTH_THROTTLE_LIMIT : 10,
      ttl: Number.isFinite(AUTH_THROTTLE_TTL) ? AUTH_THROTTLE_TTL : 60_000,
    },
  })
  @Post('login')
  async login(
    @Body() loginDto: LoginDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.login(loginDto);

    this.setAuthCookies(response, result);

    return {
      message: result.message,
      user: result.user,
    };
  }

  @Throttle({
    default: {
      limit: Number.isFinite(AUTH_THROTTLE_LIMIT) ? AUTH_THROTTLE_LIMIT : 10,
      ttl: Number.isFinite(AUTH_THROTTLE_TTL) ? AUTH_THROTTLE_TTL : 60_000,
    },
  })
  @Post('google')
  async googleLogin(
    @Body() googleSignupDto: GoogleSignupDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.googleLogin(googleSignupDto);

    this.setAuthCookies(response, result);

    return {
      message: result.message,
      user: result.user,
    };
  }

  @Post('refresh')
  async refresh(
    @Req() request: { cookies?: { refreshToken?: string } },
    @Res({ passthrough: true }) response: Response,
  ) {
    const refreshToken = request.cookies?.refreshToken;
    if (!refreshToken) {
      throw new UnauthorizedException('Missing refresh token');
    }

    const result = await this.authService.refresh({ refreshToken });

    this.setAuthCookies(response, result);

    return { message: result.message };
  }

  @Throttle({
    default: {
      limit: Number.isFinite(AUTH_THROTTLE_LIMIT) ? AUTH_THROTTLE_LIMIT : 10,
      ttl: Number.isFinite(AUTH_THROTTLE_TTL) ? AUTH_THROTTLE_TTL : 60_000,
    },
  })
  @HttpCode(HttpStatus.OK)
  @Post('forgot-password')
  async forgotPassword(@Body() body: ForgotPasswordDto) {
    await this.passwordResetService.forgotPassword(body);

    return {
      message:
        'If an account with that email exists, a password reset link has been sent.',
    };
  }

  @Throttle({
    default: {
      limit: Number.isFinite(AUTH_THROTTLE_LIMIT) ? AUTH_THROTTLE_LIMIT : 10,
      ttl: Number.isFinite(AUTH_THROTTLE_TTL) ? AUTH_THROTTLE_TTL : 60_000,
    },
  })
  @HttpCode(HttpStatus.OK)
  @Post('reset-password')
  resetPassword(@Body() body: ResetPasswordDto) {
    return this.passwordResetService.resetPassword(body);
  }

  
  @HttpCode(200)
@Post('logout')
async logout(
  @Req() request: { cookies?: { refreshToken?: string } },
  @Res({ passthrough: true }) response: Response,
) {
  const refreshToken = request.cookies?.refreshToken;

  if (refreshToken) {
    await this.authService.logout(refreshToken);
  }

  response.clearCookie('accessToken', this.clearAuthCookieOptions());
  response.clearCookie('refreshToken', this.clearAuthCookieOptions());

  return { message: 'Logged Out Successfully' };
}

  @UseGuards(JwtAuthGuard)
  @Post('switch-role')
  async switchRole(
    @CurrentUser() user: AuthenticatedUser,
    @Body() switchRoleDto: SwitchRoleDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.switchRole(user, switchRoleDto);

    response.cookie(
      'accessToken',
      result.accessToken,
      this.authCookieOptions(this.accessTokenMaxAge),
    );

    return {
      message: result.message,
      activeRole: result.activeRole,
    };
  }

  @UseGuards(JwtAuthGuard)
  @Patch('change-password')
  async changePassword(
    @CurrentUser('userId') userId: string,
    @Body() changePasswordDto: ChangePasswordDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.changePassword(
      { userId },
      changePasswordDto,
    );

    response.clearCookie('accessToken', this.clearAuthCookieOptions());
    response.clearCookie('refreshToken', this.clearAuthCookieOptions());

    return {
      message: result.message,
    };
  }

  private setAuthCookies(
    response: Response,
    tokens: { accessToken: string; refreshToken: string },
  ) {
    response.cookie(
      'accessToken',
      tokens.accessToken,
      this.authCookieOptions(this.accessTokenMaxAge),
    );

    response.cookie(
      'refreshToken',
      tokens.refreshToken,
      this.authCookieOptions(REFRESH_TOKEN_TTL_MS),
    );
  }

  private authCookieOptions(maxAge: number): CookieOptions {
    return {
      httpOnly: true,
      secure: this.isProduction,
      sameSite: 'strict',
      path: '/',
      maxAge,
    };
  }

  private clearAuthCookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.isProduction,
      sameSite: 'strict',
      path: '/',
    };
  }
}
