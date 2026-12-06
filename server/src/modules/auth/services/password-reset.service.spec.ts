import { createHash } from 'node:crypto';
import { BadRequestException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PrismaService } from '../../../database/prisma.service.js';
import { MailService } from './mail.service.js';
import { PasswordResetService } from './password-reset.service.js';
import { PasswordService } from './password.service.js';

describe('PasswordResetService', () => {
  let service: PasswordResetService;
  let prisma: {
    user: { findUnique: ReturnType<typeof vi.fn> };
    passwordResetToken: { findUnique: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let passwordService: PasswordService;
  let mailService: MailService;
  let tx: {
    passwordResetToken: {
      deleteMany: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
    };
    user: { update: ReturnType<typeof vi.fn> };
    userSession: { updateMany: ReturnType<typeof vi.fn> };
  };

  const user = { id: 'user-1', email: 'user@example.com' };

  beforeEach(() => {
    tx = {
      passwordResetToken: {
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
        create: vi.fn().mockResolvedValue({ id: 'reset-1' }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      user: { update: vi.fn().mockResolvedValue({}) },
      userSession: { updateMany: vi.fn().mockResolvedValue({ count: 2 }) },
    };

    prisma = {
      user: { findUnique: vi.fn().mockResolvedValue(user) },
      passwordResetToken: { findUnique: vi.fn() },
      $transaction: vi.fn((callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    };

    passwordService = {
      hashPassword: vi.fn().mockResolvedValue('new-password-hash'),
    } as unknown as PasswordService;

    mailService = {
      sendPasswordResetEmail: vi.fn().mockResolvedValue(undefined),
    } as unknown as MailService;

    const configService = {
      get: vi.fn((key: string) => {
        if (key === 'PASSWORD_RESET_EXPIRES_IN') return '1h';
        if (key === 'RESET_PASSWORD_URL')
          return 'http://localhost:5173/reset-password';
        return undefined;
      }),
    } as unknown as ConfigService;

    service = new PasswordResetService(
      prisma as unknown as PrismaService,
      passwordService,
      mailService,
      configService,
    );
  });

  describe('forgotPassword', () => {
    it('does nothing for an unknown email', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await service.forgotPassword({ email: 'missing@example.com' });

      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(mailService.sendPasswordResetEmail).not.toHaveBeenCalled();
    });

    it('stores a hashed token and emails the raw token', async () => {
      await service.forgotPassword({ email: user.email });

      expect(tx.passwordResetToken.deleteMany).toHaveBeenCalledWith({
        where: { userId: user.id, usedAt: null },
      });
      expect(tx.passwordResetToken.create).toHaveBeenCalledTimes(1);

      const created = tx.passwordResetToken.create.mock.calls[0][0].data as {
        userId: string;
        tokenHash: string;
        expiresAt: Date;
      };
      expect(created.userId).toBe(user.id);
      expect(created.expiresAt.getTime()).toBeGreaterThan(Date.now());

      const [, resetUrl] = vi.mocked(mailService.sendPasswordResetEmail).mock
        .calls[0];
      const rawToken = new URL(resetUrl).searchParams.get('token');
      expect(rawToken).toBeTruthy();
      expect(created.tokenHash).toBe(
        createHash('sha256').update(rawToken!).digest('hex'),
      );
    });

    it('does not fail the request when email delivery fails', async () => {
      const logger = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      vi.mocked(mailService.sendPasswordResetEmail).mockRejectedValue(
        new Error('smtp down'),
      );

      await expect(
        service.forgotPassword({ email: user.email }),
      ).resolves.toBeUndefined();
      expect(logger).toHaveBeenCalled();
      logger.mockRestore();
    });
  });

  describe('resetPassword', () => {
    it('rejects mismatched passwords', async () => {
      await expect(
        service.resetPassword({
          token: 'token',
          newPassword: 'Password123!',
          confirmPassword: 'OtherPassword123!',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(prisma.passwordResetToken.findUnique).not.toHaveBeenCalled();
    });

    it('rejects an expired or already used token', async () => {
      prisma.passwordResetToken.findUnique.mockResolvedValue({
        id: 'reset-1',
        userId: user.id,
        usedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      });

      await expect(
        service.resetPassword({
          token: 'token',
          newPassword: 'Password123!',
          confirmPassword: 'Password123!',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(passwordService.hashPassword).not.toHaveBeenCalled();
    });

    it('updates the password, consumes the token and revokes sessions', async () => {
      prisma.passwordResetToken.findUnique.mockResolvedValue({
        id: 'reset-1',
        userId: user.id,
        usedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
      });

      const result = await service.resetPassword({
        token: 'token',
        newPassword: 'Password123!',
        confirmPassword: 'Password123!',
      });

      expect(passwordService.hashPassword).toHaveBeenCalledWith('Password123!');
      expect(tx.passwordResetToken.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 'reset-1', usedAt: null }),
        }),
      );
      expect(tx.user.update).toHaveBeenCalledWith({
        where: { id: user.id },
        data: { passwordHash: 'new-password-hash' },
      });
      expect(tx.userSession.updateMany).toHaveBeenCalledWith({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
      expect(result).toEqual({ message: 'Password reset successfully' });
    });

    it('rejects when another request already consumed the token', async () => {
      prisma.passwordResetToken.findUnique.mockResolvedValue({
        id: 'reset-1',
        userId: user.id,
        usedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
      });
      tx.passwordResetToken.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.resetPassword({
          token: 'token',
          newPassword: 'Password123!',
          confirmPassword: 'Password123!',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(tx.user.update).not.toHaveBeenCalled();
    });
  });
});
