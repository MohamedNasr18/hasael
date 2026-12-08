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
import { GoogleService } from './services/google.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { Role } from '../../generated/prisma/enums.js';

describe('AuthService', () => {
  let authService: AuthService;
  let passwordService: PasswordService;
  let tokenService: TokenService;
  let sessionService: SessionService;
  let googleService: GoogleService;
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
      createSessionWithClient: vi.fn(),
      validateSession: vi.fn(),
      validateSessionById: vi.fn(),
      findSessionByRefreshTokenHash: vi.fn(),
      rotateRefreshToken: vi.fn(),
      hashRefreshToken: vi.fn(),
      revokeSession: vi.fn(),
      updateSessionRole: vi.fn(),
      revokeAllUserSessions: vi.fn(),
    } as unknown as SessionService;

    googleService = {
      verifyIdToken: vi.fn(),
    } as unknown as GoogleService;

    prisma = {
      $transaction: vi.fn((callback: any) => callback(prisma)),
      user: {
        findUnique: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
      },
      userRole: {
        findUnique: vi.fn(),
      },
      userSession: {
        updateMany: vi.fn(),
      },
      investorProfile: { upsert: vi.fn() },
      farmOwnerProfile: { upsert: vi.fn() },
      serviceProviderProfile: { upsert: vi.fn() },
    } as unknown as PrismaService;

    authService = new AuthService(
      passwordService,
      tokenService,
      sessionService,
      googleService,
      prisma,
    );
  });

  describe('register', () => {
    const validBody = {
      email: 'test@example.com',
      fullName: 'Test User',
      password: 'Password123!',
      confirmPassword: 'Password123!',
      role: Role.FARM_OWNER,
    };

    beforeEach(() => {
      vi.mocked(prisma.user.create).mockResolvedValue({
        id: 'user-1',
        fullName: 'Test User',
        email: 'test@example.com',
        roles: [{ role: Role.FARM_OWNER }],
      } as never);
      vi.mocked(passwordService.hashPassword).mockResolvedValue(
        'hashed-password',
      );
      vi.mocked(tokenService.generateAccessToken).mockResolvedValue(
        'access-token',
      );
      vi.mocked(tokenService.generateRefreshToken).mockResolvedValue(
        'refresh-token',
      );
      vi.mocked(tokenService.hashRefreshToken).mockReturnValue('refresh-hash');
      vi.mocked(sessionService.createSessionWithClient).mockResolvedValue({
        id: 'session-1',
      } as never);
    });

    it('registers a user with their initial role, profile and session', async () => {
      const result = await authService.register(validBody);

      expect(result.user.activeRole).toBe(Role.FARM_OWNER);
      expect(result.accessToken).toBe('access-token');
      expect(result.refreshToken).toBe('refresh-token');
      expect(passwordService.hashPassword).toHaveBeenCalledWith('Password123!');
      expect(prisma.user.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            roles: { create: { role: Role.FARM_OWNER } },
          }),
        }),
      );
      expect(prisma.farmOwnerProfile.upsert).toHaveBeenCalledWith({
        where: { userId: 'user-1' },
        create: { userId: 'user-1' },
        update: {},
      });
      expect(sessionService.createSessionWithClient).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({
          userId: 'user-1',
          activeRole: Role.FARM_OWNER,
        }),
      );
      expect(sessionService.createSession).not.toHaveBeenCalled();
    });

    it('provisions the profile that matches the chosen role', async () => {
      vi.mocked(prisma.user.create).mockResolvedValue({
        id: 'user-2',
        fullName: 'Investor',
        email: 'investor@example.com',
        roles: [{ role: Role.INVESTOR }],
      } as never);

      await authService.register({
        ...validBody,
        email: 'investor@example.com',
        role: Role.INVESTOR,
      });

      expect(prisma.investorProfile.upsert).toHaveBeenCalledWith({
        where: { userId: 'user-2' },
        create: { userId: 'user-2' },
        update: {},
      });
      expect(prisma.farmOwnerProfile.upsert).not.toHaveBeenCalled();
    });

    it('does not create a session if profile provisioning fails', async () => {
      vi.mocked(prisma.farmOwnerProfile.upsert).mockRejectedValue(
        new Error('profile insert failed'),
      );

      await expect(authService.register(validBody)).rejects.toThrow(
        'profile insert failed',
      );
      expect(sessionService.createSessionWithClient).not.toHaveBeenCalled();
    });

    it('requires an initial role', async () => {
      await expect(
        authService.register({
          email: 'test@example.com',
          fullName: 'Test User',
          password: 'Password123!',
          confirmPassword: 'Password123!',
        } as never),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('should throw ConflictException if email already exists', async () => {
      vi.mocked(prisma.user.create).mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: '7.10.1',
          meta: { target: ['email'] },
        }),
      );

      await expect(authService.register(validBody)).rejects.toThrow(
        ConflictException,
      );
    });

    it('should throw ConflictException if phone already exists', async () => {
      vi.mocked(prisma.user.create).mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: '7.10.1',
          meta: { target: ['phone'] },
        }),
      );

      await expect(
        authService.register({
          ...validBody,
          phone: '+201012345678',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('should reject ADMIN role registration', async () => {
      await expect(
        authService.register({
          ...validBody,
          role: Role.ADMIN,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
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

    it('should reject password login for a Google-only account', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        id: 'user-1',
        passwordHash: null,
        roles: [],
      } as never);

      await expect(
        authService.login({
          email: 'google@example.com',
          password: 'Password123!',
        } as never),
      ).rejects.toThrow(UnauthorizedException);

      expect(passwordService.comparePassword).not.toHaveBeenCalled();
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

  describe('googleLogin', () => {
    const mockTokenFlow = () => {
      vi.mocked(tokenService.generateAccessToken).mockResolvedValue(
        'access-token',
      );
      vi.mocked(tokenService.generateRefreshToken).mockResolvedValue(
        'refresh-token',
      );
      vi.mocked(tokenService.hashRefreshToken).mockResolvedValue(
        'refresh-hash',
      );
      vi.mocked(sessionService.createSession).mockResolvedValue({
        id: 'session-1',
      } as never);
      vi.mocked(sessionService.createSessionWithClient).mockResolvedValue({
        id: 'session-1',
      } as never);
    };

    it('should create an account for a new Google user', async () => {
      vi.mocked(googleService.verifyIdToken).mockResolvedValue({
        sub: 'google-1',
        email: 'google@example.com',
        name: 'Google User',
        picture: 'https://example.com/avatar.png',
      });

      vi.mocked(prisma.user.findUnique)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);

      vi.mocked(prisma.user.create).mockResolvedValue({
        id: 'user-google',
        fullName: 'Google User',
        email: 'google@example.com',
        roles: [{ role: Role.INVESTOR }],
      } as never);

      mockTokenFlow();

      const result = await authService.googleLogin({
        idToken: 'google-id-token',
        role: Role.INVESTOR,
      } as never);

      expect(prisma.user.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            email: 'google@example.com',
            googleId: 'google-1',
            emailVerifiedAt: expect.any(Date),
            roles: { create: { role: Role.INVESTOR } },
          }),
        }),
      );
      expect(result.accessToken).toBe('access-token');
      expect(result.user.activeRole).toBe(Role.INVESTOR);
      expect(prisma.investorProfile.upsert).toHaveBeenCalledWith({
        where: { userId: 'user-google' },
        create: { userId: 'user-google' },
        update: {},
      });
      expect(sessionService.createSessionWithClient).toHaveBeenCalled();
    });

    it('requires a role when creating a new Google account', async () => {
      vi.mocked(googleService.verifyIdToken).mockResolvedValue({
        sub: 'google-1',
        email: 'google@example.com',
        name: 'Google User',
      });

      vi.mocked(prisma.user.findUnique)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);

      await expect(
        authService.googleLogin({ idToken: 'google-id-token' } as never),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('should link Google to an existing account with the same email', async () => {
      const existing = {
        id: 'user-1',
        fullName: 'Existing User',
        email: 'google@example.com',
        googleId: null,
        avatarUrl: null,
        emailVerifiedAt: null,
        roles: [{ role: Role.FARM_OWNER }],
      };

      vi.mocked(googleService.verifyIdToken).mockResolvedValue({
        sub: 'google-1',
        email: 'google@example.com',
        name: 'Google User',
        picture: 'https://example.com/avatar.png',
      });

      vi.mocked(prisma.user.findUnique)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(existing as never);

      vi.mocked(prisma.user.update).mockResolvedValue({
        ...existing,
        googleId: 'google-1',
        emailVerifiedAt: new Date(),
        avatarUrl: 'https://example.com/avatar.png',
      } as never);

      mockTokenFlow();

      const result = await authService.googleLogin({
        idToken: 'google-id-token',
      } as never);

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: existing.id },
        data: {
          googleId: 'google-1',
          emailVerifiedAt: expect.any(Date),
          avatarUrl: 'https://example.com/avatar.png',
        },
        include: { roles: true },
      });
      expect(result.accessToken).toBe('access-token');
    });

    it('should log in an already linked Google account', async () => {
      vi.mocked(googleService.verifyIdToken).mockResolvedValue({
        sub: 'google-1',
        email: 'google@example.com',
        name: 'Google User',
        picture: 'https://example.com/avatar.png',
      });

      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        id: 'user-1',
        fullName: 'Google User',
        email: 'google@example.com',
        googleId: 'google-1',
        roles: [{ role: Role.FARM_OWNER }],
      } as never);

      mockTokenFlow();

      const result = await authService.googleLogin({
        idToken: 'google-id-token',
      } as never);

      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(result.message).toBe('Google login successful');
    });

    it('should reject an email linked to a different Google account', async () => {
      vi.mocked(googleService.verifyIdToken).mockResolvedValue({
        sub: 'google-1',
        email: 'google@example.com',
        name: 'Google User',
      });

      vi.mocked(prisma.user.findUnique)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'user-1',
          email: 'google@example.com',
          googleId: 'google-other',
          roles: [],
        } as never);

      await expect(
        authService.googleLogin({ idToken: 'google-id-token' } as never),
      ).rejects.toThrow(ConflictException);

      expect(prisma.user.update).not.toHaveBeenCalled();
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
  it('should revoke the session that owns the refresh token', async () => {
    vi.mocked(sessionService.hashRefreshToken).mockReturnValue('hash-1');
    vi.mocked(sessionService.findSessionByRefreshTokenHash).mockResolvedValue({
      id: 'token-1',
      sessionId: 'session-1',
    } as never);
    vi.mocked(sessionService.revokeSession).mockResolvedValue({
      count: 1,
    } as never);

    const result = await authService.logout('refresh-token');

    expect(sessionService.hashRefreshToken).toHaveBeenCalledWith(
      'refresh-token',
    );
    expect(sessionService.findSessionByRefreshTokenHash).toHaveBeenCalledWith(
      'hash-1',
    );
    expect(sessionService.revokeSession).toHaveBeenCalledWith('session-1');
    expect(result).toEqual({ message: 'Logged Out Successfully' });
  });

  it('should succeed without revoking when the token is not found', async () => {
    vi.mocked(sessionService.hashRefreshToken).mockReturnValue('hash-1');
    vi.mocked(sessionService.findSessionByRefreshTokenHash).mockResolvedValue(
      null,
    );

    const result = await authService.logout('unknown-token');

    expect(sessionService.revokeSession).not.toHaveBeenCalled();
    expect(result).toEqual({ message: 'Logged Out Successfully' });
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
