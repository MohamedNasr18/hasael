import { describe, it, expect, beforeEach, vi } from 'vitest';
import { JwtStrategy } from './jwt.strategy.js';
import { SessionService } from '../services/session.service.js';
import { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';

describe('JwtStrategy', () => {
  let jwtStrategy: JwtStrategy;
  let sessionService: SessionService;
  let configService: ConfigService;

  beforeEach(() => {
    sessionService = {
      validateSessionById: vi.fn(),
    } as unknown as SessionService;

    configService = {
      getOrThrow: vi.fn().mockReturnValue('test-access-secret'),
    } as unknown as ConfigService;

    jwtStrategy = new JwtStrategy(configService, sessionService);
  });

  it('should return user data for a valid session', async () => {
    vi.mocked(sessionService.validateSessionById).mockResolvedValue({
      id: 'session-1',
      userId: 'user-1',
      activeRole: 'FARM_OWNER',
    } as never);

    const result = await jwtStrategy.validate({
      sub: 'user-1',
      sessionId: 'session-1',
      activeRole: 'FARM_OWNER',
    });

    expect(result).toEqual({
      userId: 'user-1',
      sessionId: 'session-1',
      activeRole: 'FARM_OWNER',
    });

    expect(sessionService.validateSessionById).toHaveBeenCalledWith(
      'session-1',
      'user-1',
    );
  });

  it('should throw UnauthorizedException for an invalid session', async () => {
    vi.mocked(sessionService.validateSessionById).mockResolvedValue(null);

    await expect(
      jwtStrategy.validate({
        sub: 'user-1',
        sessionId: 'session-1',
        activeRole: null,
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('should use the active role stored in the session', async () => {
    vi.mocked(sessionService.validateSessionById).mockResolvedValue({
      id: 'session-1',
      userId: 'user-1',
      activeRole: 'FARM_OWNER',
    } as never);

    const result = await jwtStrategy.validate({
      sub: 'user-1',
      sessionId: 'session-1',
      activeRole: null,
    });

    expect(result.activeRole).toBe('FARM_OWNER');
  });
});
