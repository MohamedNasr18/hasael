import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter;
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
      : nodemailer.createTransport({ jsonTransport: true });
  }

  async sendPasswordResetEmail(to: string, resetUrl: string) {
    if (this.logResetLinks) {
      this.logger.log(`Password reset link for ${to}: ${resetUrl}`);
    }

    return this.transporter.sendMail({
      from: this.from,
      to,
      subject: 'Reset your Hasael password',
      text: [
        'We received a request to reset your Hasael password.',
        '',
        `Reset it here: ${resetUrl}`,
        '',
        'This link expires in 1 hour. If you did not request this, ignore this email.',
      ].join('\n'),
      html: [
        '<p>We received a request to reset your Hasael password.</p>',
        `<p><a href="${resetUrl}">Reset your password</a></p>`,
        '<p>This link expires in 1 hour. If you did not request this, ignore this email.</p>',
      ].join(''),
    });
  }
}
