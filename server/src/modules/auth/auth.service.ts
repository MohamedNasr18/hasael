import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { RegisterDto } from './dto/register.dto.js';
import { PasswordService } from './services/password.service.js';
import { LoginDto } from './dto/login.dto.js';
import { TokenService } from './services/token.service.js';
import { RefreshTokenDto } from './dto/refresh-token.dto.js';
import { LogoutDto } from './dto/logout.dto.js';
import { SwitchRoleDto } from './dto/switch-role.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { SessionService } from './services/session.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Role } from '../../generated/prisma/enums.js';
import { randomUUID } from 'node:crypto';
@Injectable()
export class AuthService {
  constructor(
    private readonly passwordService: PasswordService,
    private readonly tokenService: TokenService,
    private readonly sessionService: SessionService,
    private readonly prisma: PrismaService,
  ) {}
  async register(body: RegisterDto) {
    const existEmail = await this.prisma.user.findUnique({
      where: {
        email: body.email,
      },
    });

    if (existEmail) {
      throw new ConflictException('Email ALreadyExist');
    }

    if (body.password !== body.confirmPassword) {
      throw new BadRequestException('Passwords do not match');
    }
    const passwordHash = await this.passwordService.hashPassword(body.password);

    const selectedRole = body.role ?? Role.FARM_OWNER;
    if (selectedRole === Role.ADMIN) {
      throw new BadRequestException('You cannot register with ADMIN role');
    }
    const newUser = await this.prisma.user.create({
      data: {
        fullName: body.fullName,
        email: body.email,
        passwordHash,
        phone: body.phone,
        avatarUrl: body.avatarUrl,
        roles: {
          create: {
            role: selectedRole,
          },
        },
      },
      include: {
        roles: true,
      },
    });
    return {
      message: 'User registered successfully',
      user: {
        id: newUser.id,
        fullName: newUser.fullName,
        email: newUser.email,
        roles: newUser.roles,
      },
    };
  }
  async login(body: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: {
        email: body.email,
      },
      include: {
        roles: true,
      },
    });

    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const isPasswordValid = await this.passwordService.comparePassword(
      body.password,
      user.passwordHash,
    );

    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const activeRole = user.roles[0]?.role ?? null;
    const sessionId = randomUUID();

    const accessToken = await this.tokenService.generateAccessToken({
      sub: user.id,
      sessionId,
      activeRole,
    });

    const refreshToken = await this.tokenService.generateRefreshToken({
      sub: user.id,
      sessionId,
    });

    const refreshTokenHash =
      await this.tokenService.hashRefreshToken(refreshToken);

    await this.sessionService.createSession({
      id: sessionId,
      userId: user.id,
      refreshTokenHash,
      activeRole,
      userAgent: null,
      ipAddress: null,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });
    return {
      message: 'Login successful',
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        roles: user.roles,
        activeRole,
      },
    };
  }

  async refresh(body: RefreshTokenDto) {
    let data;

    try {
      data = await this.tokenService.verifyRefreshToken(body.refreshToken);
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const oldRefreshTokenHash = this.sessionService.hashRefreshToken(
      body.refreshToken,
    );

    // Find the old token and its session.
    const oldToken =
      await this.sessionService.findSessionByRefreshTokenHash(
        oldRefreshTokenHash,
      );

    if (!oldToken) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const session = oldToken.session;

    // Make sure the token belongs to the user and session in its JWT.
    if (session.userId !== data.sub || session.id !== data.sessionId) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    // Generate the replacement refresh token.
    const newRefreshToken = await this.tokenService.generateRefreshToken({
      sub: session.userId,
      sessionId: session.id,
    });

    const newRefreshTokenHash =
      this.sessionService.hashRefreshToken(newRefreshToken);

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    // Rotate the old token.
    const result = await this.sessionService.rotateRefreshToken(
      oldRefreshTokenHash,
      newRefreshTokenHash,
      expiresAt,
    );

    if (!result.success) {
      throw new UnauthorizedException(
        result.reused
          ? 'Refresh token reuse detected. Session revoked.'
          : 'Invalid or expired refresh token',
      );
    }

    // Generate a new access token.
    const accessToken = await this.tokenService.generateAccessToken({
      sub: session.userId,
      sessionId: session.id,
      activeRole: session.activeRole,
    });

    return {
      message: 'Token refreshed successfully',
      accessToken,
      refreshToken: newRefreshToken,
    };
  }

  
async logout(user: { userId: string; sessionId: string }, body: LogoutDto) {
  const refreshTokenHash = this.sessionService.hashRefreshToken(
    body.refreshToken,
  );

  const result =
    await this.sessionService.validateSession(refreshTokenHash);

  if (
    !result ||
    result.session.userId !== user.userId ||
    result.session.id !== user.sessionId
  ) {
    throw new UnauthorizedException('Invalid session');
  }

  await this.sessionService.revokeSession(result.session.id);

  return {
    message: 'Logged Out Successfully',
  };
}


  async switchRole(
    user: {
      userId: string;
      sessionId: string;
      activeRole: Role | null;
    },
    body: SwitchRoleDto,
  ) {
    if (!body.role) {
      throw new BadRequestException('Role is Required');
    }
    const userRole = await this.prisma.userRole.findUnique({
      where: {
        userId_role: {
          userId: user.userId,
          role: body.role,
        },
      },
    });

    if (!userRole) {
      throw new BadRequestException("You don't have this Role");
    }

    await this.sessionService.updateSessionRole(user.sessionId, body.role);

    const accessToken = await this.tokenService.generateAccessToken({
      sub: user.userId,
      sessionId: user.sessionId,
      activeRole: body.role,
    });
    return {
      message: 'Role switched successfully',
      activeRole: body.role,
      accessToken,
    };
  }

  async changePassword(user: { userId: string }, body: ChangePasswordDto) {
    const userData = await this.prisma.user.findUnique({
      where: {
        id: user.userId,
      },
    });

    if (!userData) {
      throw new UnauthorizedException('User Not Found');
    }

    const isPasswordValid = await this.passwordService.comparePassword(
      body.currentPassword,
      userData.passwordHash,
    );

    if (!isPasswordValid) {
      throw new BadRequestException('Current password is Incorrect');
    }

    const newPassword = await this.passwordService.hashPassword(
      body.newPassword,
    );

    await this.prisma.user.update({
      where: {
        id: user.userId,
      },
      data: {
        passwordHash: newPassword,
      },
    });

    await this.sessionService.revokeAllUserSessions(user.userId);
    return {
      message: 'Password Changed successfully',
    };
  }
}
