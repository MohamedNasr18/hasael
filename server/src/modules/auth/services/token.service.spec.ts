
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TokenService } from '../services/token.service.js';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';

describe('TokenService', () => {
  let tokenService: TokenService;
  let jwtService: JwtService;
  let configService: ConfigService;

  beforeEach(() => {
    jwtService = {
      signAsync: vi.fn(),
      verifyAsync: vi.fn(),
    } as unknown as JwtService;

    configService = {
      getOrThrow: vi.fn((key: string) => {
        const values: Record<string, string> = {
          JWT_ACCESS_SECRET: 'test-access-secret',
          JWT_ACCESS_EXPIRES_IN: '15m',
          JWT_REFRESH_SECRET: 'test-refresh-secret',
        };

        return values[key];
      }),
    } as unknown as ConfigService;

    tokenService = new TokenService(jwtService, configService);
  });

  it('should generate an access token', async () => {
    vi.mocked(jwtService.signAsync).mockResolvedValue('access-token');

    const result = await tokenService.generateAccessToken({
      sub: 'user-1',
      sessionId: 'session-1',
      activeRole: 'FARM_OWNER',
    });

    expect(result).toBe('access-token');
    expect(jwtService.signAsync).toHaveBeenCalledWith(
      {
        sub: 'user-1',
        sessionId: 'session-1',
        activeRole: 'FARM_OWNER',
        jti: expect.any(String),
      },
      {
        secret: 'test-access-secret',
        expiresIn: '15m',
      },
    );
  });

  it('should generate a refresh token', async () => {
    vi.mocked(jwtService.signAsync).mockResolvedValue('refresh-token');

    const result = await tokenService.generateRefreshToken({
      sub: 'user-1',
      sessionId: 'session-1',
    });

    expect(result).toBe('refresh-token');
    expect(jwtService.signAsync).toHaveBeenCalledWith(
      {
        sub: 'user-1',
        sessionId: 'session-1',
        jti: expect.any(String),
      },
      {
        secret: 'test-refresh-secret',
        expiresIn: '7d',
      },
    );
  });

  it('should verify an access token', async () => {
    vi.mocked(jwtService.verifyAsync).mockResolvedValue({
      sub: 'user-1',
      sessionId: 'session-1',
    });

    const result = await tokenService.verifyAccessToken('access-token');

    expect(result).toEqual({
      sub: 'user-1',
      sessionId: 'session-1',
    });
    expect(jwtService.verifyAsync).toHaveBeenCalledWith('access-token', {
      secret: 'test-access-secret',
    });
  });

  it('should verify a refresh token', async () => {
    vi.mocked(jwtService.verifyAsync).mockResolvedValue({
      sub: 'user-1',
      sessionId: 'session-1',
    });

    const result = await tokenService.verifyRefreshToken('refresh-token');

    expect(result).toEqual({
      sub: 'user-1',
      sessionId: 'session-1',
    });
    expect(jwtService.verifyAsync).toHaveBeenCalledWith('refresh-token', {
      secret: 'test-refresh-secret',
    });
  });

  it('should hash a refresh token', () => {
    const result = tokenService.hashRefreshToken('refresh-token');

    expect(result).toBeTruthy();
    expect(result).not.toBe('refresh-token');
    expect(result).toHaveLength(64);
  });
});
