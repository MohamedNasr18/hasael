import {
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GoogleService } from './google.service.js';

function configWith(clientId?: string) {
  return {
    get: vi.fn((key: string) =>
      key === 'GOOGLE_CLIENT_ID' ? clientId : undefined,
    ),
  } as unknown as ConfigService;
}

describe('GoogleService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fails clearly when Google sign-in is not configured', async () => {
    const service = new GoogleService(configWith());

    await expect(service.verifyIdToken('token')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('verifies a token and normalizes the profile', async () => {
    const service = new GoogleService(configWith('client-id'));
    vi.spyOn(OAuth2Client.prototype, 'verifyIdToken').mockResolvedValue({
      getPayload: () => ({
        sub: 'google-1',
        email: '  User@Example.COM ',
        email_verified: true,
        name: '  Google User  ',
        picture: 'https://example.com/avatar.png',
      }),
    } as never);

    await expect(service.verifyIdToken('token')).resolves.toEqual({
      sub: 'google-1',
      email: 'user@example.com',
      name: 'Google User',
      picture: 'https://example.com/avatar.png',
    });
  });

  it('uses the email prefix when Google returns no name', async () => {
    const service = new GoogleService(configWith('client-id'));
    vi.spyOn(OAuth2Client.prototype, 'verifyIdToken').mockResolvedValue({
      getPayload: () => ({
        sub: 'google-1',
        email: 'user@example.com',
        email_verified: true,
      }),
    } as never);

    const profile = await service.verifyIdToken('token');
    expect(profile.name).toBe('user');
  });

  it('rejects unverified Google emails', async () => {
    const service = new GoogleService(configWith('client-id'));
    vi.spyOn(OAuth2Client.prototype, 'verifyIdToken').mockResolvedValue({
      getPayload: () => ({
        sub: 'google-1',
        email: 'user@example.com',
        email_verified: false,
      }),
    } as never);

    await expect(service.verifyIdToken('token')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects invalid tokens', async () => {
    const service = new GoogleService(configWith('client-id'));
    vi.spyOn(OAuth2Client.prototype, 'verifyIdToken').mockRejectedValue(
      new Error('bad token'),
    );

    await expect(service.verifyIdToken('token')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
