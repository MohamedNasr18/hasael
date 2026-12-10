import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SessionService } from './session.service.js';
import { TokenService } from './token.service.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Role, UserStatus } from '../../../generated/prisma/enums.js';

describe('SessionService', () => {
  let service: SessionService;

  const tx = {
    userSession: {
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      findUnique: vi.fn(),
    },
    refreshToken: {
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
  };

  const prisma = {
    userSession: {
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      findUnique: vi.fn(),
    },
    refreshToken: {
      create: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    $transaction: vi.fn(
      async (callback: (transaction: typeof tx) => Promise<unknown>) =>
        callback(tx),
    ),
  };

  const tokenService = {
    hashRefreshToken: vi.fn(),
  };

  const validSession = {
    id: 'session-id',
    userId: 'user-id',
    activeRole: Role.FARM_OWNER,
    revokedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
    user: {
      status: UserStatus.ACTIVE,
    },
  };

  const validRefreshToken = {
    id: 'token-id',
    sessionId: 'session-id',
    tokenHash: 'refresh-hash',
    usedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
    session: validSession,
  };

  beforeEach(() => {
    vi.resetAllMocks();

    prisma.$transaction.mockImplementation(
      async (callback: (transaction: typeof tx) => Promise<unknown>) =>
        callback(tx),
    );

    service = new SessionService(
      tokenService as unknown as TokenService,
      prisma as unknown as PrismaService,
    );
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should create a session and its refresh token', async () => {
    const sessionData = {
      id: 'session-id',
      userId: 'user-id',
      refreshTokenHash: 'refresh-hash',
      activeRole: Role.FARM_OWNER,
      userAgent: null,
      ipAddress: null,
      sessionExpiresAt: new Date('2027-02-01'),
      tokenExpiresAt: new Date('2027-01-08'),
    };

    tx.userSession.create.mockResolvedValue(validSession);
    tx.refreshToken.create.mockResolvedValue({});

    const result = await service.createSession(sessionData);

    expect(tx.userSession.create).toHaveBeenCalledWith({
      data: {
        id: sessionData.id,
        userId: sessionData.userId,
        activeRole: sessionData.activeRole,
        userAgent: sessionData.userAgent,
        ipAddress: sessionData.ipAddress,
        expiresAt: sessionData.sessionExpiresAt,
      },
    });

    expect(tx.refreshToken.create).toHaveBeenCalledWith({
      data: {
        sessionId: sessionData.id,
        tokenHash: sessionData.refreshTokenHash,
        expiresAt: sessionData.tokenExpiresAt,
      },
    });

    expect(result).toEqual(validSession);
  });

  it('should never let a refresh token outlive its session', async () => {
    const sessionData = {
      id: 'session-id',
      userId: 'user-id',
      refreshTokenHash: 'refresh-hash',
      activeRole: Role.FARM_OWNER,
      userAgent: null,
      ipAddress: null,
      sessionExpiresAt: new Date('2027-01-01'),
      tokenExpiresAt: new Date('2027-02-01'),
    };

    tx.userSession.create.mockResolvedValue(validSession);
    tx.refreshToken.create.mockResolvedValue({});

    await service.createSession(sessionData);

    expect(tx.refreshToken.create).toHaveBeenCalledWith({
      data: {
        sessionId: sessionData.id,
        tokenHash: sessionData.refreshTokenHash,
        expiresAt: sessionData.sessionExpiresAt,
      },
    });
  });

  it('should revoke a session', async () => {
    prisma.userSession.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.revokeSession('session-id');

    expect(prisma.userSession.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'session-id',
        revokedAt: null,
      },
      data: {
        revokedAt: expect.any(Date),
      },
    });

    expect(result.count).toBe(1);
  });

  it('should find a refresh token by its hash', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue(validRefreshToken);

    const result = await service.findSessionByRefreshTokenHash('refresh-hash');

    expect(prisma.refreshToken.findUnique).toHaveBeenCalledWith({
      where: {
        tokenHash: 'refresh-hash',
      },
      include: {
        session: {
          include: {
            user: {
              select: {
                status: true,
              },
            },
          },
        },
      },
    });

    expect(result).toEqual(validRefreshToken);
  });

  it('should validate a valid refresh token and session', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue(validRefreshToken);

    const result = await service.validateSession('refresh-hash');

    expect(result).toEqual({
      refreshToken: validRefreshToken,
      session: validSession,
    });
  });

  it('should return null if refresh token does not exist', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue(null);

    const result = await service.validateSession('refresh-hash');

    expect(result).toBeNull();
  });

  it('should return null if refresh token was already used', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue({
      ...validRefreshToken,
      usedAt: new Date(),
    });

    const result = await service.validateSession('refresh-hash');

    expect(result).toBeNull();
  });

  it('should return null if refresh token is expired', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue({
      ...validRefreshToken,
      expiresAt: new Date(Date.now() - 60_000),
    });

    const result = await service.validateSession('refresh-hash');

    expect(result).toBeNull();
  });

  it('should return null if session is revoked', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue({
      ...validRefreshToken,
      session: {
        ...validSession,
        revokedAt: new Date(),
      },
    });

    const result = await service.validateSession('refresh-hash');

    expect(result).toBeNull();
  });

  it('should return null if session is expired', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue({
      ...validRefreshToken,
      session: {
        ...validSession,
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    const result = await service.validateSession('refresh-hash');

    expect(result).toBeNull();
  });

  it('should hash a refresh token', () => {
    tokenService.hashRefreshToken.mockReturnValue('hashed-token');

    const result = service.hashRefreshToken('refresh-token');

    expect(tokenService.hashRefreshToken).toHaveBeenCalledWith('refresh-token');

    expect(result).toBe('hashed-token');
  });

  it('should update session role', async () => {
    prisma.userSession.update.mockResolvedValue({
      ...validSession,
      activeRole: Role.FARM_OWNER,
    });

    const result = await service.updateSessionRole(
      'session-id',
      Role.FARM_OWNER,
    );

    expect(prisma.userSession.update).toHaveBeenCalledWith({
      where: {
        id: 'session-id',
      },
      data: {
        activeRole: Role.FARM_OWNER,
      },
    });

    expect(result.activeRole).toBe(Role.FARM_OWNER);
  });

  it('should revoke all user sessions', async () => {
    prisma.userSession.updateMany.mockResolvedValue({ count: 2 });

    const result = await service.revokeAllUserSessions('user-id');

    expect(prisma.userSession.updateMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-id',
        revokedAt: null,
      },
      data: {
        revokedAt: expect.any(Date),
      },
    });

    expect(result.count).toBe(2);
  });

  it('should validate session by id', async () => {
    prisma.userSession.findUnique.mockResolvedValue(validSession);

    const result = await service.validateSessionById('session-id', 'user-id');

    expect(prisma.userSession.findUnique).toHaveBeenCalledWith({
      where: { id: 'session-id' },
      include: {
        user: {
          select: { status: true },
        },
      },
    });

    expect(result).toEqual(validSession);
  });

  it('should return null if session does not exist', async () => {
    prisma.userSession.findUnique.mockResolvedValue(null);

    const result = await service.validateSessionById('session-id', 'user-id');

    expect(result).toBeNull();
  });

  it('should return null if session belongs to another user', async () => {
    prisma.userSession.findUnique.mockResolvedValue({
      ...validSession,
      userId: 'another-user',
    });

    const result = await service.validateSessionById('session-id', 'user-id');

    expect(result).toBeNull();
  });

  it('should return null if session is revoked', async () => {
    prisma.userSession.findUnique.mockResolvedValue({
      ...validSession,
      revokedAt: new Date(),
    });

    const result = await service.validateSessionById('session-id', 'user-id');

    expect(result).toBeNull();
  });

  it('should return null if session is expired', async () => {
    prisma.userSession.findUnique.mockResolvedValue({
      ...validSession,
      expiresAt: new Date(Date.now() - 60_000),
    });

    const result = await service.validateSessionById('session-id', 'user-id');

    expect(result).toBeNull();
  });

  it('should rotate a valid refresh token', async () => {
    tx.refreshToken.findUnique.mockResolvedValue(validRefreshToken);
    tx.refreshToken.updateMany.mockResolvedValue({ count: 1 });

    const newToken = {
      id: 'new-token-id',
      sessionId: 'session-id',
      tokenHash: 'new-refresh-hash',
    };

    tx.refreshToken.create.mockResolvedValue(newToken);

    const result = await service.rotateRefreshToken(
      'refresh-hash',
      'new-refresh-hash',
      new Date('2027-01-01'),
    );

    expect(tx.refreshToken.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'token-id',
        usedAt: null,
        expiresAt: {
          gt: expect.any(Date),
        },
        session: {
          is: {
            revokedAt: null,
            expiresAt: {
              gt: expect.any(Date),
            },
            user: {
              is: {
                status: UserStatus.ACTIVE,
              },
            },
          },
        },
      },
      data: {
        usedAt: expect.any(Date),
      },
    });

    expect(tx.refreshToken.create).toHaveBeenCalledWith({
      data: {
        sessionId: 'session-id',
        tokenHash: 'new-refresh-hash',
        expiresAt: validSession.expiresAt,
      },
    });

    expect(tx.refreshToken.update).toHaveBeenCalledWith({
      where: { id: 'token-id' },
      data: { replacedById: 'new-token-id' },
    });

    expect(result.success).toBe(true);
    expect(result.reused).toBe(false);
    expect(result.newToken).toEqual(newToken);
  });

  it('should revoke session if an already used token is reused', async () => {
    tx.refreshToken.findUnique.mockResolvedValue({
      ...validRefreshToken,
      usedAt: new Date(),
    });

    tx.userSession.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.rotateRefreshToken(
      'refresh-hash',
      'new-refresh-hash',
      new Date('2027-01-01'),
    );

    expect(tx.userSession.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'session-id',
        revokedAt: null,
      },
      data: {
        revokedAt: expect.any(Date),
      },
    });

    expect(result).toEqual({
      success: false,
      reused: true,
    });

    expect(tx.refreshToken.create).not.toHaveBeenCalled();
  });

  it('should reject an expired refresh token', async () => {
    tx.refreshToken.findUnique.mockResolvedValue({
      ...validRefreshToken,
      expiresAt: new Date(Date.now() - 60_000),
    });

    const result = await service.rotateRefreshToken(
      'refresh-hash',
      'new-refresh-hash',
      new Date('2027-01-01'),
    );

    expect(result).toEqual({
      success: false,
      reused: false,
    });

    expect(tx.refreshToken.create).not.toHaveBeenCalled();
  });

  it('should return failure if old token does not exist', async () => {
    tx.refreshToken.findUnique.mockResolvedValue(null);

    const result = await service.rotateRefreshToken(
      'refresh-hash',
      'new-refresh-hash',
      new Date('2027-01-01'),
    );

    expect(result).toEqual({
      success: false,
      reused: false,
    });
  });

  it('should detect reuse after a concurrent refresh request', async () => {
    tx.refreshToken.findUnique
      .mockResolvedValueOnce(validRefreshToken)
      .mockResolvedValueOnce({
        ...validRefreshToken,
        usedAt: new Date(),
      });

    tx.refreshToken.updateMany.mockResolvedValue({ count: 0 });
    tx.userSession.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.rotateRefreshToken(
      'refresh-hash',
      'new-refresh-hash',
      new Date('2027-01-01'),
    );

    expect(tx.userSession.updateMany).toHaveBeenCalled();

    expect(result).toEqual({
      success: false,
      reused: true,
    });
  });

  it('should reject access token sessions belonging to suspended users', async () => {
    prisma.userSession.findUnique.mockResolvedValue({
      ...validSession,
      user: {
        status: UserStatus.SUSPENDED,
      },
    });

    const result = await service.validateSessionById('session-id', 'user-id');

    expect(result).toBeNull();
  });

  it('should reject refresh token sessions belonging to suspended users', async () => {
    prisma.refreshToken.findUnique.mockResolvedValue({
      ...validRefreshToken,
      session: {
        ...validSession,
        user: {
          status: UserStatus.SUSPENDED,
        },
      },
    });

    const result = await service.validateSession('refresh-hash');

    expect(result).toBeNull();
  });

  it('should reject refresh token rotation for suspended users', async () => {
    tx.refreshToken.findUnique.mockResolvedValue({
      ...validRefreshToken,
      session: {
        ...validSession,
        user: {
          status: UserStatus.SUSPENDED,
        },
      },
    });

    const result = await service.rotateRefreshToken(
      'refresh-hash',
      'new-refresh-hash',
      new Date(Date.now() + 60_000),
    );

    expect(result).toEqual({
      success: false,
      reused: false,
    });

    expect(tx.refreshToken.updateMany).not.toHaveBeenCalled();
    expect(tx.refreshToken.create).not.toHaveBeenCalled();
    expect(tx.refreshToken.update).not.toHaveBeenCalled();
  });

  it('should reject rotation when the atomic claim fails without token reuse', async () => {
    tx.refreshToken.findUnique
      .mockResolvedValueOnce(validRefreshToken)
      .mockResolvedValueOnce({
        ...validRefreshToken,
        session: {
          ...validSession,
          user: {
            status: UserStatus.SUSPENDED,
          },
        },
      });

    tx.refreshToken.updateMany.mockResolvedValue({ count: 0 });

    const result = await service.rotateRefreshToken(
      'refresh-hash',
      'new-refresh-hash',
      new Date(Date.now() + 60_000),
    );

    expect(result).toEqual({
      success: false,
      reused: false,
    });

    expect(tx.refreshToken.create).not.toHaveBeenCalled();
    expect(tx.refreshToken.update).not.toHaveBeenCalled();
    expect(tx.userSession.updateMany).not.toHaveBeenCalled();
  });

  it('should preserve refresh token reuse detection for suspended users', async () => {
    tx.refreshToken.findUnique.mockResolvedValue({
      ...validRefreshToken,
      usedAt: new Date(),
      session: {
        ...validSession,
        user: {
          status: UserStatus.SUSPENDED,
        },
      },
    });

    tx.userSession.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.rotateRefreshToken(
      'refresh-hash',
      'new-refresh-hash',
      new Date(Date.now() + 60_000),
    );

    expect(result).toEqual({
      success: false,
      reused: true,
    });

    expect(tx.userSession.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'session-id',
        revokedAt: null,
      },
      data: {
        revokedAt: expect.any(Date),
      },
    });

    expect(tx.refreshToken.create).not.toHaveBeenCalled();
  });
});
