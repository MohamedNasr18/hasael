import { Controller, Get, Header, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { BackgroundWork } from '../common/lifecycle/background-work.js';
import { PrismaService } from '../database/prisma.service.js';

export const READINESS_TIMEOUT_MS = 3_000;

/**
 * Container and proxy health checks. Public, never throttled, and they reveal
 * nothing about the infrastructure.
 */
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly work: BackgroundWork,
  ) {}

  /** The process is up. Never touches the database. */
  @Get('live')
  @Header('Cache-Control', 'no-store')
  live() {
    return { status: 'ok' };
  }

  /** The database answers within 3 seconds and the app is not shutting down. */
  @Get('ready')
  @Header('Cache-Control', 'no-store')
  async ready(@Res({ passthrough: true }) response: Response) {
    const ready =
      !this.work.isStopping &&
      (await this.prisma.isReady(READINESS_TIMEOUT_MS));
    if (!ready) response.status(503);
    return { status: ready ? 'ok' : 'unavailable' };
  }
}
