import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { buildResetPasswordEmailTemplate } from '../templates/reset-password-email.template.js';

import { parseDurationMs } from '../../../common/utils/duration.js';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  /** Null in production without SMTP: delivery fails instead of pretending. */
  private readonly transporter: Transporter | null;
  private readonly from: string;
  private readonly isProduction: boolean;
  private readonly logResetLinks: boolean;

  constructor(private readonly configService: ConfigService) {
    this.from =
      this.configService.get<string>('MAIL_FROM') ??
      'Hasael <no-reply@hasael.local>';
    this.isProduction =
      this.configService.get<string>('NODE_ENV') === 'production';

    const host = this.configService.get<string>('MAIL_HOST');

    if (this.isProduction && !host) {
      this.logger.warn(
        'MAIL_HOST is not configured; password reset emails cannot be delivered',
      );
    }

    // Only print links when development has no SMTP server to deliver them.
    this.logResetLinks = !this.isProduction && !host;

    this.transporter = host
      ? nodemailer.createTransport({
          host,
          port: Number(this.configService.get<string>('MAIL_PORT') ?? 587),
          secure: this.configService.get<string>('MAIL_SECURE') === 'true',
          auth: this.configService.get<string>('MAIL_USER')
            ? {
                user: this.configService.getOrThrow<string>('MAIL_USER'),
                pass: this.configService.get<string>('MAIL_PASSWORD') ?? '',
              }
            : undefined,
        })
      : this.isProduction
        ? null
        : nodemailer.createTransport({ jsonTransport: true });
  }

  async sendPasswordResetEmail(to: string, resetUrl: string) {
  if (this.logResetLinks) {
    this.logger.log(`Password reset link for ${to}: ${resetUrl}`);
  }

  const ttlMs = parseDurationMs(
    this.configService.get<string>('PASSWORD_RESET_EXPIRES_IN'),
    60 * 60 * 1000,
  );

  const template = buildResetPasswordEmailTemplate(resetUrl, ttlMs);

  if (!this.transporter) {
    throw new ServiceUnavailableException('Email delivery is not configured');
  }

  return this.transporter.sendMail({
    from: this.from,
    to,
    ...template,
  });
}
}
