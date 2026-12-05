import {
  Body,
  Controller,
  Post,
  Patch,
  UseGuards,
  Req,
  Res,
  ValidationPipe,
  UsePipes,
} from '@nestjs/common';

import type { Response } from 'express';
import { AuthService } from './auth.service.js';
import { RegisterDto } from './dto/register.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { LogoutDto } from './dto/logout.dto.js';
import { SwitchRoleDto } from './dto/switch-role.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { Role } from '../../generated/prisma/enums.js';
const validationPipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}
  @Post('register')
  @UsePipes(validationPipe)
  register(@Body() registerDto: RegisterDto) {
    return this.authService.register(registerDto);
  }

  @Post('login')
  @UsePipes(validationPipe)
  async login(
    @Body() loginDto: LoginDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.login(loginDto);

    response.cookie('accessToken', result.accessToken, {
      httpOnly: true,
      sameSite: 'strict',
      maxAge: 15 * 60 * 1000,
    });

    response.cookie('refreshToken', result.refreshToken, {
      httpOnly: true,
      sameSite: 'strict',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    return {
      message: result.message,
      user: result.user,
    };
  }
  @Post('refresh')
  async refresh(
    @Req() request: { cookies: { refreshToken?: string } },
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.refresh({
      refreshToken: request.cookies.refreshToken!,
    });

    response.cookie('accessToken', result.accessToken, {
      httpOnly: true,
      sameSite: 'strict',
      maxAge: 15 * 60 * 1000,
    });

    response.cookie('refreshToken', result.refreshToken, {
      httpOnly: true,
      sameSite: 'strict',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    return {
      message: result.message,
    };
  }
  @UseGuards(JwtAuthGuard)
  @Post('logout')
  async logout(
    @Req()
    request: {
      user: { userId: string; sessionId: string };
      cookies: { refreshToken?: string };
    },
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.logout(request.user, {
      refreshToken: request.cookies.refreshToken!,
    });

    response.clearCookie('accessToken');
    response.clearCookie('refreshToken');

    return {
      message: result.message,
    };
  }
  @UseGuards(JwtAuthGuard)
  @Post('switch-role')
  async switchRole(
    @Req()
    request: {
      user: { userId: string; sessionId: string; activeRole: Role | null };
    },
    @Body() switchRoleDto: SwitchRoleDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.switchRole(
      request.user,
      switchRoleDto,
    );

    response.cookie('accessToken', result.accessToken, {
      httpOnly: true,
      sameSite: 'strict',
      maxAge: 15 * 60 * 1000,
    });

    return {
      message: result.message,
      activeRole: result.activeRole,
    };
  }
  @UseGuards(JwtAuthGuard)
  @Patch('change-password')
  async changePassword(
    @Req() request: { user: { userId: string } },
    @Body() changePasswordDto: ChangePasswordDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.changePassword(
      request.user,
      changePasswordDto,
    );

    response.clearCookie('accessToken');
    response.clearCookie('refreshToken');

    return {
      message: result.message,
    };
  }
}
