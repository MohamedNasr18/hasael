import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';

import { AuthService } from './auth.service.js';
import { PasswordService } from './services/password.service.js';
import { TokenService } from './services/token.service.js';
import { SessionService } from './services/session.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Role } from '../../generated/prisma/enums.js';

describe('AuthService', () => {
  let authService: AuthService;
  let passwordService: PasswordService;
  let tokenService: TokenService;
  let sessionService: SessionService;
  let prisma: PrismaService;

  beforeEach(() => {
    passwordService = {
      hashPassword: vi.fn(),
      comparePassword: vi.fn(),
    } as unknown as PasswordService;

    tokenService = {
      generateAccessToken: vi.fn(),
      generateRefreshToken: vi.fn(),
      verifyRefreshToken: vi.fn(),
      hashRefreshToken: vi.fn(),
    } as unknown as TokenService;

    sessionService = {
      createSession: vi.fn(),
      validateSession: vi.fn(),
      validateSessionById: vi.fn(),
      findSessionByRefreshTokenHash: vi.fn(),
      rotateRefreshToken: vi.fn(),
      hashRefreshToken: vi.fn(),
      revokeSession: vi.fn(),
      updateSessionRole: vi.fn(),
      revokeAllUserSessions: vi.fn(),
    } as unknown as SessionService;

    prisma = {
      user: {
        findUnique: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
      },
      userRole: {
        findUnique: vi.fn(),
      },
    } as unknown as PrismaService;

    authService = new AuthService(
      passwordService,
      tokenService,
      sessionService,
      prisma,
    );
  });

  describe('register', () => {
    it('should register a new user', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue(null);

      vi.mocked(passwordService.hashPassword).mockResolvedValue(
        'hashed-password',
      );

      vi.mocked(prisma.user.create).mockResolvedValue({
        id: 'user-1',
        fullName: 'Test User',
        email: 'test@example.com',
        roles: [{ role: Role.FARM_OWNER }],
      } as never);

      const result = await authService.register({
        email: 'test@example.com',
        fullName: 'Test User',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      } as never);

      expect(result).toBeDefined();

      expect(passwordService.hashPassword).toHaveBeenCalledWith('Password123!');

      expect(prisma.user.create).toHaveBeenCalled();
    });

    it('should throw ConflictException if email already exists', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        id: 'user-1',
      } as never);

      await expect(
        authService.register({
          email: 'test@example.com',
          fullName: 'Test User',
          password: 'Password123!',
          confirmPassword: 'Password123!',
        } as never),
      ).rejects.toThrow(ConflictException);
    });

    it('should reject ADMIN role registration', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue(null);

      await expect(
        authService.register({
          email: 'test@example.com',
          fullName: 'Test User',
          password: 'Password123!',
          confirmPassword: 'Password123!',
          role: Role.ADMIN,
        } as never),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('login', () => {
    it('should login successfully', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        id: 'user-1',
        email: 'test@example.com',
        fullName: 'Test User',
        passwordHash: 'hashed-password',
        roles: [{ role: Role.FARM_OWNER }],
      } as never);

      vi.mocked(passwordService.comparePassword).mockResolvedValue(true);

      vi.mocked(tokenService.generateAccessToken).mockResolvedValue(
        'access-token',
      );

      vi.mocked(tokenService.generateRefreshToken).mockResolvedValue(
        'refresh-token',
      );

      vi.mocked(tokenService.hashRefreshToken).mockReturnValue('refresh-hash');

      vi.mocked(sessionService.createSession).mockResolvedValue({
        id: 'session-1',
      } as never);

      const result = await authService.login({
        email: 'test@example.com',
        password: 'Password123!',
      } as never);

      expect(result).toBeDefined();
      expect(result.accessToken).toBe('access-token');
      expect(result.refreshToken).toBe('refresh-token');

      expect(sessionService.createSession).toHaveBeenCalled();
    });

    it('should throw UnauthorizedException for unknown email', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue(null);

      await expect(
        authService.login({
          email: 'unknown@example.com',
          password: 'Password123!',
        } as never),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('should throw UnauthorizedException for wrong password', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        id: 'user-1',
        passwordHash: 'hashed-password',
        roles: [],
      } as never);

      vi.mocked(passwordService.comparePassword).mockResolvedValue(false);

      await expect(
        authService.login({
          email: 'test@example.com',
          password: 'WrongPassword123!',
        } as never),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('refresh', () => {
    it('should refresh tokens successfully', async () => {
      vi.mocked(tokenService.verifyRefreshToken).mockResolvedValue({
        sub: 'user-1',
        sessionId: 'session-1',
      } as never);

      vi.mocked(sessionService.hashRefreshToken)
        .mockReturnValueOnce('old-refresh-hash')
        .mockReturnValueOnce('new-refresh-hash');

      vi.mocked(sessionService.findSessionByRefreshTokenHash).mockResolvedValue(
        {
          id: 'token-1',
          usedAt: null,
          expiresAt: new Date(Date.now() + 60_000),
          session: {
            id: 'session-1',
            userId: 'user-1',
            activeRole: Role.FARM_OWNER,
            revokedAt: null,
            expiresAt: new Date(Date.now() + 60_000),
          },
        } as never,
      );

      vi.mocked(tokenService.generateRefreshToken).mockResolvedValue(
        'new-refresh-token',
      );

      vi.mocked(sessionService.rotateRefreshToken).mockResolvedValue({
        success: true,
        reused: false,
      } as never);

      vi.mocked(tokenService.generateAccessToken).mockResolvedValue(
        'new-access-token',
      );

      const result = await authService.refresh({
        refreshToken: 'old-refresh-token',
      } as never);

      expect(result.accessToken).toBe('new-access-token');
      expect(result.refreshToken).toBe('new-refresh-token');

      expect(sessionService.rotateRefreshToken).toHaveBeenCalledWith(
        'old-refresh-hash',
        'new-refresh-hash',
        expect.any(Date),
      );
    });

    it('should reject an invalid session', async () => {
      vi.mocked(tokenService.verifyRefreshToken).mockResolvedValue({
        sub: 'user-1',
        sessionId: 'session-1',
      } as never);

      vi.mocked(tokenService.hashRefreshToken).mockReturnValue('refresh-hash');

      vi.mocked(sessionService.findSessionByRefreshTokenHash).mockResolvedValue(
        null,
      );

      await expect(
        authService.refresh({
          refreshToken: 'invalid-token',
        } as never),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('should reject if refresh token rotation fails', async () => {
      vi.mocked(tokenService.verifyRefreshToken).mockResolvedValue({
        sub: 'user-1',
        sessionId: 'session-1',
      } as never);

      vi.mocked(sessionService.hashRefreshToken)
        .mockReturnValueOnce('old-refresh-hash')
        .mockReturnValueOnce('new-refresh-hash');

      vi.mocked(sessionService.findSessionByRefreshTokenHash).mockResolvedValue(
        {
          id: 'token-1',
          usedAt: null,
          expiresAt: new Date(Date.now() + 60_000),
          session: {
            id: 'session-1',
            userId: 'user-1',
            activeRole: Role.FARM_OWNER,
            revokedAt: null,
            expiresAt: new Date(Date.now() + 60_000),
          },
        } as never,
      );

      vi.mocked(tokenService.generateRefreshToken).mockResolvedValue(
        'new-refresh-token',
      );

      vi.mocked(sessionService.rotateRefreshToken).mockResolvedValue({
        success: false,
        reused: false,
      } as never);

      await expect(
        authService.refresh({
          refreshToken: 'old-refresh-token',
        } as never),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('logout', () => {
    it('should logout successfully', async () => {
      vi.mocked(tokenService.hashRefreshToken).mockReturnValue('refresh-hash');

      vi.mocked(sessionService.validateSession).mockResolvedValue({
        refreshToken: {
          id: 'token-1',
        },
        session: {
          id: 'session-1',
          userId: 'user-1',
        },
      } as never);

      vi.mocked(sessionService.revokeSession).mockResolvedValue({
        count: 1,
      } as never);

      const result = await authService.logout(
        { userId: 'user-1', sessionId: 'session-1' },
        { refreshToken: 'refresh-token' } as never,
      );

      expect(result).toBeDefined();

      expect(sessionService.revokeSession).toHaveBeenCalledWith('session-1');
    });

    it('should reject an invalid session', async () => {
      vi.mocked(tokenService.hashRefreshToken).mockReturnValue('refresh-hash');

      vi.mocked(sessionService.validateSession).mockResolvedValue(null);

      await expect(
        authService.logout({ userId: 'user-1', sessionId: 'session-1' }, {
          refreshToken: 'refresh-token',
        } as never),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('switchRole', () => {
    it('should switch to an assigned role', async () => {
      vi.mocked(prisma.userRole.findUnique).mockResolvedValue({
        userId: 'user-1',
        role: Role.FARM_OWNER,
      } as never);

      vi.mocked(sessionService.updateSessionRole).mockResolvedValue({
        activeRole: Role.FARM_OWNER,
      } as never);

      vi.mocked(tokenService.generateAccessToken).mockResolvedValue(
        'new-access-token',
      );

      const result = await authService.switchRole(
        {
          userId: 'user-1',
          sessionId: 'session-1',
          activeRole: null,
        },
        { role: Role.FARM_OWNER } as never,
      );

      expect(result).toBeDefined();
      expect(result.accessToken).toBe('new-access-token');

      expect(sessionService.updateSessionRole).toHaveBeenCalled();
    });

    it('should reject a role that the user does not have', async () => {
      vi.mocked(prisma.userRole.findUnique).mockResolvedValue(null);

      await expect(
        authService.switchRole(
          {
            userId: 'user-1',
            sessionId: 'session-1',
            activeRole: null,
          },
          { role: Role.FARM_OWNER } as never,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('changePassword', () => {
    it('should change password successfully', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        id: 'user-1',
        passwordHash: 'old-hash',
      } as never);

      vi.mocked(passwordService.comparePassword).mockResolvedValue(true);

      vi.mocked(passwordService.hashPassword).mockResolvedValue('new-hash');

      vi.mocked(prisma.user.update).mockResolvedValue({
        id: 'user-1',
      } as never);

      vi.mocked(sessionService.revokeAllUserSessions).mockResolvedValue({
        count: 1,
      } as never);

      const result = await authService.changePassword({ userId: 'user-1' }, {
        currentPassword: 'OldPassword123!',
        newPassword: 'NewPassword123!',
      } as never);

      expect(result).toBeDefined();
      expect(prisma.user.update).toHaveBeenCalled();

      expect(sessionService.revokeAllUserSessions).toHaveBeenCalledWith(
        'user-1',
      );
    });

    it('should reject an incorrect current password', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        id: 'user-1',
        passwordHash: 'old-hash',
      } as never);

      vi.mocked(passwordService.comparePassword).mockResolvedValue(false);

      await expect(
        authService.changePassword({ userId: 'user-1' }, {
          currentPassword: 'WrongPassword123!',
          newPassword: 'NewPassword123!',
        } as never),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
