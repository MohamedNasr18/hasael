import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';

import { AuthService } from './auth.service.js';
import { PasswordService } from './services/password.service.js';
import { TokenService } from './services/token.service.js';
import { SessionService } from './services/session.service.js';
import { GoogleService } from './services/google.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { Role, UserStatus } from '../../generated/prisma/enums.js';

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

    it('provisions the default role when registration omits a role', async () => {
      const result = await authService.register({ ...validBody, role: undefined });

      expect(result.user.activeRole).toBe(Role.FARM_OWNER);
      expect(prisma.farmOwnerProfile.upsert).toHaveBeenCalled();
      expect(sessionService.createSessionWithClient).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({ activeRole: Role.FARM_OWNER }),
      );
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
        status: UserStatus.ACTIVE,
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

    it('should reject password login for a suspended account', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        id: 'user-1',
        email: 'test@example.com',
        passwordHash: 'hashed-password',
        status: UserStatus.SUSPENDED,
        roles: [{ role: Role.FARM_OWNER }],
      } as never);

      vi.mocked(passwordService.comparePassword).mockResolvedValue(true);

      await expect(
        authService.login({
          email: 'test@example.com',
          password: 'Password123!',
        }),
      ).rejects.toThrow(ForbiddenException);

      expect(sessionService.createSession).not.toHaveBeenCalled();
      expect(tokenService.generateAccessToken).not.toHaveBeenCalled();
      expect(tokenService.generateRefreshToken).not.toHaveBeenCalled();
    });

    it('should not reveal account suspension when the password is incorrect', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        id: 'user-1',
        email: 'test@example.com',
        passwordHash: 'hashed-password',
        status: UserStatus.SUSPENDED,
        roles: [{ role: Role.FARM_OWNER }],
      } as never);

      vi.mocked(passwordService.comparePassword).mockResolvedValue(false);

      await expect(
        authService.login({
          email: 'test@example.com',
          password: 'WrongPassword123!',
        }),
      ).rejects.toThrow(UnauthorizedException);

      expect(sessionService.createSession).not.toHaveBeenCalled();
      expect(tokenService.generateAccessToken).not.toHaveBeenCalled();
      expect(tokenService.generateRefreshToken).not.toHaveBeenCalled();
    });
  });

  describe('googleLogin', () => {
    const profile = {
      sub: 'google-1',
      email: 'google@example.com',
      name: 'Google User',
      picture: 'https://example.com/avatar.png',
    };

    const linkedUser = {
      id: 'user-google',
      fullName: 'Google User',
      email: profile.email,
      googleId: profile.sub,
      status: UserStatus.ACTIVE,
      roles: [{ role: Role.INVESTOR }],
    };

    const credentials = {
      idToken: 'google-id-token',
    };

    const uniqueConstraintError = () =>
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.1',
      });

    const expectNoSession = () => {
      expect(sessionService.createSession).not.toHaveBeenCalled();
      expect(sessionService.createSessionWithClient).not.toHaveBeenCalled();

      expect(tokenService.generateAccessToken).not.toHaveBeenCalled();

      expect(tokenService.generateRefreshToken).not.toHaveBeenCalled();
    };

    beforeEach(() => {
      vi.mocked(googleService.verifyIdToken).mockResolvedValue(profile);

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
    });

    it('should create an account for a new Google user', async () => {
      vi.mocked(prisma.user.findUnique)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);

      vi.mocked(prisma.user.create).mockResolvedValue(linkedUser as never);

      const result = await authService.googleLogin({
        ...credentials,
        role: Role.INVESTOR,
      });

      expect(prisma.user.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            email: profile.email,
            googleId: profile.sub,
            emailVerifiedAt: expect.any(Date),
            roles: {
              create: { role: Role.INVESTOR },
            },
          }),
        }),
      );

      expect(result.accessToken).toBe('access-token');
      expect(result.user.activeRole).toBe(Role.INVESTOR);
      expect(prisma.investorProfile.upsert).toHaveBeenCalledWith({
        where: { userId: linkedUser.id },
        create: { userId: linkedUser.id },
        update: {},
      });
      expect(sessionService.createSessionWithClient).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({ userId: linkedUser.id, activeRole: Role.INVESTOR }),
      );
      expect(sessionService.createSession).not.toHaveBeenCalled();
    });

    it('provisions the default role when a new Google account omits it', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue(null);
      vi.mocked(prisma.user.create).mockResolvedValue({
        ...linkedUser,
        roles: [{ role: Role.FARM_OWNER }],
      } as never);

      const result = await authService.googleLogin(credentials);

      expect(result.user.activeRole).toBe(Role.FARM_OWNER);
      expect(prisma.farmOwnerProfile.upsert).toHaveBeenCalled();
      expect(sessionService.createSessionWithClient).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({ activeRole: Role.FARM_OWNER }),
      );
    });

    it('should reject automatic linking by email', async () => {
      vi.mocked(prisma.user.findUnique)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          ...linkedUser,
          googleId: null,
          passwordHash: 'existing-password-hash',
          emailVerifiedAt: null,
        } as never);

      await expect(authService.googleLogin(credentials)).rejects.toThrow(
        ConflictException,
      );

      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();

      expectNoSession();
    });

    it('should reject automatic linking even for a verified local email', async () => {
      vi.mocked(prisma.user.findUnique)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          ...linkedUser,
          googleId: null,
          passwordHash: 'existing-password-hash',
          emailVerifiedAt: new Date(),
        } as never);

      await expect(authService.googleLogin(credentials)).rejects.toThrow(
        ConflictException,
      );

      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();

      expectNoSession();
    });

    it('should log in an already linked Google account', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue(linkedUser as never);

      const result = await authService.googleLogin(credentials);

      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();

      expect(result.message).toBe('Google login successful');
      expect(result.user.id).toBe(linkedUser.id);
      expect(result.user.activeRole).toBe(Role.INVESTOR);
    });

    it('should reject an email linked to a different Google account', async () => {
      vi.mocked(prisma.user.findUnique)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          ...linkedUser,
          googleId: 'google-other',
        } as never);

      await expect(authService.googleLogin(credentials)).rejects.toThrow(
        ConflictException,
      );

      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();

      expectNoSession();
    });

    it('should reject a suspended Google account', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        ...linkedUser,
        status: UserStatus.SUSPENDED,
      } as never);

      await expect(authService.googleLogin(credentials)).rejects.toThrow(
        ForbiddenException,
      );

      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();

      expectNoSession();
    });

    it('should reject ADMIN registration before Google verification', async () => {
      await expect(
        authService.googleLogin({
          ...credentials,
          role: Role.ADMIN,
        }),
      ).rejects.toThrow(BadRequestException);

      expect(googleService.verifyIdToken).not.toHaveBeenCalled();

      expect(prisma.user.findUnique).not.toHaveBeenCalled();

      expectNoSession();
    });

    it('should preserve existing roles when another role is requested', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue(linkedUser as never);

      const result = await authService.googleLogin({
        ...credentials,
        role: Role.SERVICE_PROVIDER,
      });

      expect(result.user.id).toBe(linkedUser.id);

      expect(result.user.roles).toEqual([{ role: Role.INVESTOR }]);

      expect(result.user.activeRole).toBe(Role.INVESTOR);
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('should recover concurrent creation using the same Google ID', async () => {
      vi.mocked(prisma.user.findUnique)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(linkedUser as never);

      vi.mocked(prisma.user.create).mockRejectedValue(uniqueConstraintError());

      const result = await authService.googleLogin(credentials);

      expect(prisma.user.findUnique).toHaveBeenLastCalledWith({
        where: { googleId: profile.sub },
        include: { roles: true },
      });

      expect(result.user.id).toBe(linkedUser.id);
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(sessionService.createSession).toHaveBeenCalledTimes(1);
    });

    it('should reject concurrent conflicts without a matching Google ID', async () => {
      vi.mocked(prisma.user.findUnique)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);

      vi.mocked(prisma.user.create).mockRejectedValue(uniqueConstraintError());

      await expect(authService.googleLogin(credentials)).rejects.toThrow(
        ConflictException,
      );

      expect(prisma.user.update).not.toHaveBeenCalled();

      expectNoSession();
    });

    it('should reject suspended accounts recovered after concurrent creation', async () => {
      vi.mocked(prisma.user.findUnique)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          ...linkedUser,
          status: UserStatus.SUSPENDED,
        } as never);

      vi.mocked(prisma.user.create).mockRejectedValue(uniqueConstraintError());

      await expect(authService.googleLogin(credentials)).rejects.toThrow(
        ForbiddenException,
      );

      expectNoSession();
    });

    it('should propagate unexpected database errors', async () => {
      const databaseError = new Error('Database unavailable');

      vi.mocked(prisma.user.findUnique)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);

      vi.mocked(prisma.user.create).mockRejectedValue(databaseError);

      await expect(authService.googleLogin(credentials)).rejects.toBe(
        databaseError,
      );

      expectNoSession();
    });

    it('should reject invalid Google tokens without creating an account', async () => {
      vi.mocked(googleService.verifyIdToken).mockRejectedValue(
        new UnauthorizedException('Invalid Google ID token'),
      );

      await expect(authService.googleLogin(credentials)).rejects.toThrow(
        UnauthorizedException,
      );

      expect(prisma.user.findUnique).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();

      expectNoSession();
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
      vi.mocked(sessionService.findSessionByRefreshTokenHash).mockResolvedValue(
        {
          id: 'token-1',
          sessionId: 'session-1',
        } as never,
      );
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
