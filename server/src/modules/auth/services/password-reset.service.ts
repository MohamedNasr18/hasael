import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import { UserStatus } from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { parseDurationMs } from '../../../common/utils/duration.js';
import {
  describeError,
  maskEmail,
} from '../../../common/utils/log-safety.js';
import type { ForgotPasswordDto } from '../dto/forgot-password.dto.js';
import type { ResetPasswordDto } from '../dto/reset-password.dto.js';
import { MailService } from './mail.service.js';
import { PasswordService } from './password.service.js';

const DEFAULT_RESET_TTL_MS = 60 * 60 * 1_000;
const DEFAULT_RESET_URL = 'http://localhost:3000/reset-password';

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);
  private readonly tokenTtlMs: number;
  private readonly resetUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwordService: PasswordService,
    private readonly mailService: MailService,
    private readonly configService: ConfigService,
  ) {
    this.tokenTtlMs = parseDurationMs(
      this.configService.get<string>('PASSWORD_RESET_EXPIRES_IN'),
      DEFAULT_RESET_TTL_MS,
    );
    this.resetUrl =
      this.configService.get<string>('RESET_PASSWORD_URL') ?? DEFAULT_RESET_URL;
  }

  /**
   * Always resolves without revealing whether the email belongs to an account.
   */
  async forgotPassword(body: ForgotPasswordDto): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email: body.email },
    });

    if (!user || user.status !== UserStatus.ACTIVE) {
      return;
    }

    const token = randomBytes(32).toString('hex');
    const tokenHash = this.hashToken(token);
    const expiresAt = new Date(Date.now() + this.tokenTtlMs);

    await this.prisma.$transaction(async (tx) => {
      // Only the newest link should work.
      await tx.passwordResetToken.deleteMany({
        where: { userId: user.id, usedAt: null },
      });

      await tx.passwordResetToken.create({
        data: { userId: user.id, tokenHash, expiresAt },
      });
    });

    try {
      await this.mailService.sendPasswordResetEmail(
        user.email,
        this.buildResetUrl(token),
      );
    } catch (error) {
      this.logger.error(
        `Failed to send password reset email to ${maskEmail(user.email)}: ${describeError(error)}`,
      );
    }
  }

  async resetPassword(body: ResetPasswordDto) {
    if (body.newPassword !== body.confirmPassword) {
      throw new BadRequestException('Passwords do not match');
    }

    const resetToken = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: this.hashToken(body.token) },
      include: {
        user: {
          select: {
            status: true,
          },
        },
      },
    });

    if (
      !resetToken ||
      resetToken.usedAt !== null ||
      resetToken.expiresAt <= new Date() ||
      resetToken.user.status !== UserStatus.ACTIVE
    ) {
      throw new BadRequestException('Invalid or expired password reset token');
    }

    const passwordHash = await this.passwordService.hashPassword(
      body.newPassword,
    );

    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.passwordResetToken.updateMany({
        where: {
          id: resetToken.id,
          usedAt: null,
          expiresAt: { gt: new Date() },
          user: {
            is: {
              status: UserStatus.ACTIVE,
            },
          },
        },
        data: { usedAt: new Date() },
      });

      if (claimed.count === 0) {
        throw new BadRequestException(
          'Invalid or expired password reset token',
        );
      }

      const updatedUser = await tx.user.updateMany({
        where: {
          id: resetToken.userId,
          status: UserStatus.ACTIVE,
        },
        data: { passwordHash },
      });

      if (updatedUser.count !== 1) {
        throw new BadRequestException(
          'Invalid or expired password reset token',
        );
      }

      // A password reset invalidates every existing session.
      await tx.userSession.updateMany({
        where: { userId: resetToken.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });

    return { message: 'Password reset successfully' };
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private buildResetUrl(token: string): string {
    const url = new URL(this.resetUrl);
    url.searchParams.set('token', token);
    return url.toString();
  }
}
