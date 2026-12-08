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
import { SwitchRoleDto } from './dto/switch-role.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { GoogleSignupDto } from './dto/google-signup.dto.js';
import { SessionService } from './services/session.service.js';
import { GoogleService } from './services/google.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Role } from '../../generated/prisma/enums.js';
import { randomUUID } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client.js';
import { ensureRoleProfile } from '../users/profiles/profile-provisioning.js';

@Injectable()
export class AuthService {
  constructor(
    private readonly passwordService: PasswordService,
    private readonly tokenService: TokenService,
    private readonly sessionService: SessionService,
    private readonly googleService: GoogleService,
    private readonly prisma: PrismaService,
  ) {}
  async register(body: RegisterDto) {
    if (!body.role) {
      throw new BadRequestException('Role is required');
    }

    const selectedRole = body.role;
    if (selectedRole === Role.ADMIN) {
      throw new BadRequestException('You cannot register with ADMIN role');
    }

    if (body.password !== body.confirmPassword) {
      throw new BadRequestException('Passwords do not match');
    }

    const passwordHash = await this.passwordService.hashPassword(body.password);

    try {
      // User, initial role, role profile and session are created together so a
      // failed registration leaves no partial records.
      return await this.prisma.$transaction(async (tx) => {
        const newUser = await tx.user.create({
          data: {
            fullName: body.fullName,
            email: body.email,
            passwordHash,
            phone: body.phone,
            avatarUrl: body.avatarUrl,
            roles: { create: { role: selectedRole } },
          },
          include: { roles: true },
        });

        await ensureRoleProfile(tx, newUser.id, selectedRole);

        return this.createAuthResult(
          newUser,
          selectedRole,
          'User registered successfully',
          tx,
        );
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        const target = JSON.stringify(e.meta ?? {}) + e.message;
        if (target.includes('phone')) {
          throw new ConflictException('Phone already exists');
        }
        throw new ConflictException('Email already exists');
      }
      throw e;
    }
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

    if (!user || !user.passwordHash) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const isPasswordValid = await this.passwordService.comparePassword(
      body.password,
      user.passwordHash,
    );

    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    return this.createAuthResult(
      user,
      user.roles[0]?.role ?? null,
      'Login successful',
    );
  }

  async googleLogin(body: GoogleSignupDto) {
    const profile = await this.googleService.verifyIdToken(body.idToken);

    const selectedRole = body.role;
    if (selectedRole === Role.ADMIN) {
      throw new BadRequestException('You cannot register with ADMIN role');
    }

    let user = await this.prisma.user.findUnique({
      where: { googleId: profile.sub },
      include: { roles: true },
    });

    if (!user) {
      const existing = await this.prisma.user.findUnique({
        where: { email: profile.email },
        include: { roles: true },
      });

      if (existing) {
        if (existing.googleId && existing.googleId !== profile.sub) {
          throw new ConflictException(
            'This email is already linked to another Google account',
          );
        }

        user = await this.prisma.user.update({
          where: { id: existing.id },
          data: {
            googleId: profile.sub,
            emailVerifiedAt: existing.emailVerifiedAt ?? new Date(),
            avatarUrl: existing.avatarUrl ?? profile.picture,
          },
          include: { roles: true },
        });
      } else {
        if (!selectedRole) {
          throw new BadRequestException('Role is required');
        }

        const initialRole = selectedRole;

        try {
          // New Google accounts provision their role and profile atomically.
          return await this.prisma.$transaction(async (tx) => {
            const created = await tx.user.create({
              data: {
                fullName: profile.name,
                email: profile.email,
                googleId: profile.sub,
                avatarUrl: profile.picture,
                emailVerifiedAt: new Date(),
                roles: { create: { role: initialRole } },
              },
              include: { roles: true },
            });

            await ensureRoleProfile(tx, created.id, initialRole);

            return this.createAuthResult(
              created,
              initialRole,
              'Google login successful',
              tx,
            );
          });
        } catch (error) {
          if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2002'
          ) {
            // A concurrent request may have created or linked the account.
            user = await this.prisma.user.findUnique({
              where: { googleId: profile.sub },
              include: { roles: true },
            });
          }

          if (!user) {
            throw new ConflictException('Could not complete Google sign-in');
          }
        }
      }
    }

    if (!user) {
      throw new ConflictException('Could not complete Google sign-in');
    }

    return this.createAuthResult(
      user,
      user.roles[0]?.role ?? null,
      'Google login successful',
    );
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

  async logout(refreshToken: string) {
  const refreshTokenHash = this.sessionService.hashRefreshToken(refreshToken);

  const token =
    await this.sessionService.findSessionByRefreshTokenHash(refreshTokenHash);

  if (!token) {
    return { message: 'Logged Out Successfully' };
  }

  await this.sessionService.revokeSession(token.sessionId);

  return { message: 'Logged Out Successfully' };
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

    if (!userData.passwordHash) {
      throw new BadRequestException(
        'This account uses Google sign-in. Use forgot password to set a password.',
      );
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

  private async createAuthResult(
    user: {
      id: string;
      fullName: string;
      email: string;
      roles: { role: Role }[];
    },
    activeRole: Role | null,
    message: string,
    client?: Prisma.TransactionClient,
  ) {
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

    const refreshTokenHash = this.tokenService.hashRefreshToken(refreshToken);

    const sessionData = {
      id: sessionId,
      userId: user.id,
      refreshTokenHash,
      activeRole,
      userAgent: null,
      ipAddress: null,
      sessionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      tokenExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    };

    if (client) {
      await this.sessionService.createSessionWithClient(client, sessionData);
    } else {
      await this.sessionService.createSession(sessionData);
    }

    return {
      message,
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
}
