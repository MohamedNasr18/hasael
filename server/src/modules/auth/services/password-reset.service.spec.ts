import { createHash } from 'node:crypto';
import { BadRequestException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PrismaService } from '../../../database/prisma.service.js';
import { UserStatus } from '../../../generated/prisma/enums.js';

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
    user: {
      updateMany: ReturnType<typeof vi.fn>;
    };
    userSession: {
      updateMany: ReturnType<typeof vi.fn>;
    };
  };

  const user = {
    id: 'user-1',
    email: 'user@example.com',
    status: UserStatus.ACTIVE,
  };

  const resetRequest = {
    token: 'token',
    newPassword: 'Password123!',
    confirmPassword: 'Password123!',
  };

  const validResetToken = () => ({
    id: 'reset-1',
    userId: user.id,
    usedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
    user: {
      status: UserStatus.ACTIVE,
    },
  });

  const expectNoPasswordMutation = () => {
    expect(tx.user.updateMany).not.toHaveBeenCalled();
    expect(tx.userSession.updateMany).not.toHaveBeenCalled();
  };

  beforeEach(() => {
    tx = {
      passwordResetToken: {
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
        create: vi.fn().mockResolvedValue({ id: 'reset-1' }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },

      user: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },

      userSession: {
        updateMany: vi.fn().mockResolvedValue({ count: 2 }),
      },
    };

    prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue(user),
      },

      passwordResetToken: {
        findUnique: vi.fn(),
      },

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

        if (key === 'RESET_PASSWORD_URL') {
          return 'http://localhost:5173/reset-password';
        }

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

      await expect(
        service.forgotPassword({
          email: 'missing@example.com',
        }),
      ).resolves.toBeUndefined();

      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(mailService.sendPasswordResetEmail).not.toHaveBeenCalled();
    });

    it('does nothing for a suspended account', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...user,
        status: UserStatus.SUSPENDED,
      });

      await expect(
        service.forgotPassword({ email: user.email }),
      ).resolves.toBeUndefined();

      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(tx.passwordResetToken.create).not.toHaveBeenCalled();
      expect(tx.passwordResetToken.deleteMany).not.toHaveBeenCalled();
      expect(mailService.sendPasswordResetEmail).not.toHaveBeenCalled();
    });

    it('stores a hashed token and emails the raw token', async () => {
      await service.forgotPassword({ email: user.email });

      expect(tx.passwordResetToken.deleteMany).toHaveBeenCalledWith({
        where: {
          userId: user.id,
          usedAt: null,
        },
      });

      expect(tx.passwordResetToken.create).toHaveBeenCalledTimes(1);

      const created = tx.passwordResetToken.create.mock.calls[0][0].data as {
        userId: string;
        tokenHash: string;
        expiresAt: Date;
      };

      expect(created.userId).toBe(user.id);
      expect(created.expiresAt.getTime()).toBeGreaterThan(Date.now());

      expect(mailService.sendPasswordResetEmail).toHaveBeenCalledTimes(1);

      const [recipient, resetUrl] = vi.mocked(
        mailService.sendPasswordResetEmail,
      ).mock.calls[0];

      const rawToken = new URL(resetUrl).searchParams.get('token');

      expect(recipient).toBe(user.email);
      expect(rawToken).toMatch(/^[0-9a-f]{64}$/);

      expect(created.tokenHash).toBe(
        createHash('sha256').update(rawToken!).digest('hex'),
      );

      expect(created.tokenHash).not.toBe(rawToken);
    });

    it('does not fail the request when email delivery fails', async () => {
      const logger = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);

      try {
        vi.mocked(mailService.sendPasswordResetEmail).mockRejectedValue(
          new Error('smtp down'),
        );

        await expect(
          service.forgotPassword({ email: user.email }),
        ).resolves.toBeUndefined();

        expect(mailService.sendPasswordResetEmail).toHaveBeenCalledTimes(1);
        expect(logger).toHaveBeenCalled();
      } finally {
        logger.mockRestore();
      }
    });
  });

  describe('resetPassword', () => {
    it('rejects mismatched passwords', async () => {
      await expect(
        service.resetPassword({
          ...resetRequest,
          confirmPassword: 'OtherPassword123!',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(prisma.passwordResetToken.findUnique).not.toHaveBeenCalled();
      expectNoPasswordMutation();
    });

    it('rejects an unknown reset token', async () => {
      prisma.passwordResetToken.findUnique.mockResolvedValue(null);

      await expect(service.resetPassword(resetRequest)).rejects.toBeInstanceOf(
        BadRequestException,
      );

      expect(passwordService.hashPassword).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();

      expectNoPasswordMutation();
    });

    it('rejects an already used reset token', async () => {
      prisma.passwordResetToken.findUnique.mockResolvedValue({
        ...validResetToken(),
        usedAt: new Date(),
      });

      await expect(service.resetPassword(resetRequest)).rejects.toBeInstanceOf(
        BadRequestException,
      );

      expect(passwordService.hashPassword).not.toHaveBeenCalled();
      expectNoPasswordMutation();
    });

    it('rejects an expired reset token', async () => {
      prisma.passwordResetToken.findUnique.mockResolvedValue({
        ...validResetToken(),
        expiresAt: new Date(Date.now() - 60_000),
      });

      await expect(service.resetPassword(resetRequest)).rejects.toBeInstanceOf(
        BadRequestException,
      );

      expect(passwordService.hashPassword).not.toHaveBeenCalled();
      expectNoPasswordMutation();
    });

    it('rejects reset tokens belonging to suspended accounts', async () => {
      prisma.passwordResetToken.findUnique.mockResolvedValue({
        ...validResetToken(),
        user: {
          status: UserStatus.SUSPENDED,
        },
      });

      await expect(service.resetPassword(resetRequest)).rejects.toThrow(
        'Invalid or expired password reset token',
      );

      expect(passwordService.hashPassword).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(tx.passwordResetToken.updateMany).not.toHaveBeenCalled();

      expectNoPasswordMutation();
    });

    it('updates the password, consumes the token and revokes sessions', async () => {
      prisma.passwordResetToken.findUnique.mockResolvedValue(validResetToken());

      const result = await service.resetPassword(resetRequest);

      expect(prisma.passwordResetToken.findUnique).toHaveBeenCalledWith({
        where: {
          tokenHash: createHash('sha256')
            .update(resetRequest.token)
            .digest('hex'),
        },
        include: {
          user: {
            select: {
              status: true,
            },
          },
        },
      });

      expect(passwordService.hashPassword).toHaveBeenCalledWith(
        resetRequest.newPassword,
      );

      expect(tx.passwordResetToken.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'reset-1',
          usedAt: null,
          expiresAt: {
            gt: expect.any(Date),
          },
          user: {
            is: {
              status: UserStatus.ACTIVE,
            },
          },
        },
        data: {
          usedAt: expect.any(Date),
        },
      });

      expect(tx.user.updateMany).toHaveBeenCalledWith({
        where: {
          id: user.id,
          status: UserStatus.ACTIVE,
        },
        data: {
          passwordHash: 'new-password-hash',
        },
      });

      expect(tx.userSession.updateMany).toHaveBeenCalledWith({
        where: {
          userId: user.id,
          revokedAt: null,
        },
        data: {
          revokedAt: expect.any(Date),
        },
      });

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);

      expect(result).toEqual({
        message: 'Password reset successfully',
      });
    });

    it('rejects when another request already consumed the token', async () => {
      prisma.passwordResetToken.findUnique.mockResolvedValue(validResetToken());

      tx.passwordResetToken.updateMany.mockResolvedValue({
        count: 0,
      });

      await expect(service.resetPassword(resetRequest)).rejects.toBeInstanceOf(
        BadRequestException,
      );

      expect(tx.passwordResetToken.updateMany).toHaveBeenCalledTimes(1);
      expectNoPasswordMutation();
    });

    it('rejects when the account is suspended before the atomic token claim', async () => {
      prisma.passwordResetToken.findUnique.mockResolvedValue(validResetToken());

      tx.passwordResetToken.updateMany.mockResolvedValue({
        count: 0,
      });

      await expect(service.resetPassword(resetRequest)).rejects.toThrow(
        'Invalid or expired password reset token',
      );

      expect(tx.passwordResetToken.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            user: {
              is: {
                status: UserStatus.ACTIVE,
              },
            },
          }),
        }),
      );

      expectNoPasswordMutation();
    });

    it('rejects when the account becomes unavailable before the password update', async () => {
      prisma.passwordResetToken.findUnique.mockResolvedValue(validResetToken());

      tx.passwordResetToken.updateMany.mockResolvedValue({
        count: 1,
      });

      tx.user.updateMany.mockResolvedValue({
        count: 0,
      });

      await expect(service.resetPassword(resetRequest)).rejects.toThrow(
        'Invalid or expired password reset token',
      );

      expect(tx.user.updateMany).toHaveBeenCalledWith({
        where: {
          id: user.id,
          status: UserStatus.ACTIVE,
        },
        data: {
          passwordHash: 'new-password-hash',
        },
      });

      expect(tx.userSession.updateMany).not.toHaveBeenCalled();
    });
  });
});
