import { describe, expect, it } from 'vitest';
import { validateEnvironment } from './environment.js';

const production = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://localhost/staging',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  JWT_ACCESS_EXPIRES_IN: '15m',
  CORS_ORIGINS: 'https://localhost',
  RESET_PASSWORD_URL: 'https://localhost/reset-password',
  ISOLATED_LOCAL_TEST: 'true',
};

describe('production environment validation', () => {
  it('accepts isolated local configuration without providers', () => {
    expect(validateEnvironment(production)).toEqual(production);
  });
  it('rejects isolation on public staging', () => {
    expect(() =>
      validateEnvironment({
        ...production,
        CORS_ORIGINS: 'https://example.com',
      }),
    ).toThrow('ISOLATED_LOCAL_TEST');
  });
  it('requires external providers on public staging', () => {
    expect(() =>
      validateEnvironment({ ...production, ISOLATED_LOCAL_TEST: 'false' }),
    ).toThrow(
      /GOOGLE_CLIENT_ID.*CLOUDINARY_CLOUD_NAME.*MAIL_HOST.*PAYMOB_MODE/,
    );
  });
  it('rejects shared secrets without revealing them', () => {
    const secret = 'private-secret-'.repeat(3);
    expect(() =>
      validateEnvironment({
        ...production,
        JWT_ACCESS_SECRET: secret,
        JWT_REFRESH_SECRET: secret,
      }),
    ).toThrow('JWT_REFRESH_SECRET');
    try {
      validateEnvironment({
        ...production,
        JWT_ACCESS_SECRET: secret,
        JWT_REFRESH_SECRET: secret,
      });
    } catch (error) {
      expect(String(error)).not.toContain(secret);
    }
  });
});
