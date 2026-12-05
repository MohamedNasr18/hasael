import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SessionService } from './session.service.js';
import { TokenService } from './token.service.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Role } from '../../../generated/prisma/enums.js';

describe('SessionService', () => {
  let service: SessionService;

  const prisma = {
    userSession: {
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      findUnique: vi.fn(),
    },
  };

  const tokenService = {
    hashRefreshToken: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();

    service = new SessionService(
      tokenService as unknown as TokenService,
      prisma as unknown as PrismaService,
    );
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should create a session', async () => {
    const sessionData = {
      id: 'session-id',
      userId: 'user-id',
      refreshTokenHash: 'refresh-hash',
      activeRole: Role.FARM_OWNER,
      userAgent: null,
      ipAddress: null,
      expiresAt: new Date('2027-01-01'),
    };

    prisma.userSession.create.mockResolvedValue(sessionData);

    const result = await service.createSession(sessionData);

    expect(prisma.userSession.create).toHaveBeenCalledWith({
      data: sessionData,
    });
    expect(result).toEqual(sessionData);
  });

  it('should revoke a session', async () => {
    prisma.userSession.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.revokeSession('refresh-hash');

    expect(prisma.userSession.updateMany).toHaveBeenCalledWith({
      where: {
        refreshTokenHash: 'refresh-hash',
        revokedAt: null,
      },
      data: {
        revokedAt: expect.any(Date),
      },
    });
    expect(result.count).toBe(1);
  });

  it('should find a session by refresh token hash', async () => {
    const session = {
      id: 'session-id',
      refreshTokenHash: 'refresh-hash',
    };

    prisma.userSession.findUnique.mockResolvedValue(session);

    const result = await service.findSessionByRefreshTokenHash('refresh-hash');

    expect(prisma.userSession.findUnique).toHaveBeenCalledWith({
      where: {
        refreshTokenHash: 'refresh-hash',
      },
    });
    expect(result).toEqual(session);
  });

  it('should validate a valid session', async () => {
    const session = {
      id: 'session-id',
      userId: 'user-id',
      refreshTokenHash: 'refresh-hash',
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
    };

    prisma.userSession.findUnique.mockResolvedValue(session);

    const result = await service.validateSession('refresh-hash');

    expect(result).toEqual(session);
  });

  it('should return null if session does not exist', async () => {
    prisma.userSession.findUnique.mockResolvedValue(null);

    const result = await service.validateSession('refresh-hash');

    expect(result).toBeNull();
  });

  it('should return null if session is revoked', async () => {
    prisma.userSession.findUnique.mockResolvedValue({
      id: 'session-id',
      revokedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });

    const result = await service.validateSession('refresh-hash');

    expect(result).toBeNull();
  });

  it('should return null if session is expired', async () => {
    prisma.userSession.findUnique.mockResolvedValue({
      id: 'session-id',
      revokedAt: null,
      expiresAt: new Date(Date.now() - 60_000),
    });

    const result = await service.validateSession('refresh-hash');

    expect(result).toBeNull();
  });

  it('should hash refresh token', () => {
    tokenService.hashRefreshToken.mockReturnValue('hashed-token');

    const result = service.hashRefreshToken('refresh-token');

    expect(tokenService.hashRefreshToken).toHaveBeenCalledWith('refresh-token');
    expect(result).toBe('hashed-token');
  });

  it('should update session role', async () => {
    prisma.userSession.update.mockResolvedValue({
      id: 'session-id',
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
    const session = {
      id: 'session-id',
      userId: 'user-id',
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
    };

    prisma.userSession.findUnique.mockResolvedValue(session);

    const result = await service.validateSessionById('session-id', 'user-id');

    expect(result).toEqual(session);
  });

  it('should return null if session id does not exist', async () => {
    prisma.userSession.findUnique.mockResolvedValue(null);

    const result = await service.validateSessionById('session-id', 'user-id');

    expect(result).toBeNull();
  });

  it('should return null if session belongs to another user', async () => {
    prisma.userSession.findUnique.mockResolvedValue({
      id: 'session-id',
      userId: 'another-user',
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
    });

    const result = await service.validateSessionById('session-id', 'user-id');

    expect(result).toBeNull();
  });

  it('should return null if session by id is revoked', async () => {
    prisma.userSession.findUnique.mockResolvedValue({
      id: 'session-id',
      userId: 'user-id',
      revokedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });

    const result = await service.validateSessionById('session-id', 'user-id');

    expect(result).toBeNull();
  });

  it('should return null if session by id is expired', async () => {
    prisma.userSession.findUnique.mockResolvedValue({
      id: 'session-id',
      userId: 'user-id',
      revokedAt: null,
      expiresAt: new Date(Date.now() - 60_000),
    });

    const result = await service.validateSessionById('session-id', 'user-id');

    expect(result).toBeNull();
  });

  it('should update refresh token only if old token hash matches', async () => {
    prisma.userSession.updateMany.mockResolvedValue({ count: 1 });

    const expiresAt = new Date('2027-01-01');

    const result = await service.updateRefreshToken(
      'session-id',
      'old-refresh-hash',
      'new-refresh-hash',
      expiresAt,
    );

    expect(prisma.userSession.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'session-id',
        refreshTokenHash: 'old-refresh-hash',
        revokedAt: null,
        expiresAt: {
          gt: expect.any(Date),
        },
      },
      data: {
        refreshTokenHash: 'new-refresh-hash',
        expiresAt,
      },
    });

    expect(result.count).toBe(1);
  });

  it('should return count zero if old refresh token hash does not match', async () => {
    prisma.userSession.updateMany.mockResolvedValue({ count: 0 });

    const result = await service.updateRefreshToken(
      'session-id',
      'old-refresh-hash',
      'new-refresh-hash',
      new Date('2027-01-01'),
    );

    expect(result.count).toBe(0);
  });
});
