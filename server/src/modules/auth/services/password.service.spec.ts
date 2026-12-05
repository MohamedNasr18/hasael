import { describe, it, expect, beforeEach } from 'vitest';
import { PasswordService } from '../services/password.service.js';

describe('PasswordService', () => {
  let passwordService: PasswordService;

  beforeEach(() => {
    passwordService = new PasswordService();
  });

  it('should hash a password', async () => {
    const password = 'MyPassword123';

    const hash = await passwordService.hashPassword(password);

    expect(hash).not.toBe(password);
    expect(hash).toBeTruthy();
  });

  it('should return true for a correct password', async () => {
    const password = 'MyPassword123';
    const hash = await passwordService.hashPassword(password);

    const result = await passwordService.comparePassword(
      password,
      hash,
    );

    expect(result).toBe(true);
  });

  it('should return false for an incorrect password', async () => {
    const hash = await passwordService.hashPassword('MyPassword123');

    const result = await passwordService.comparePassword(
      'WrongPassword123',
      hash,
    );

    expect(result).toBe(false);
  });
});