import { describe, expect, it, vi } from 'vitest';
import type { Response } from 'express';
import { BackgroundWork } from '../common/lifecycle/background-work.js';
import type { PrismaService } from '../database/prisma.service.js';
import { HealthController } from './health.controller.js';

describe('health probes', () => {
  it('keeps liveness independent of PostgreSQL and reports readiness failure', async () => {
    const isReady = vi.fn().mockResolvedValue(false);
    const health = new HealthController(
      { isReady } as unknown as PrismaService,
      new BackgroundWork(),
    );
    const status = vi.fn();
    const response = { status } as unknown as Response;
    expect(health.live()).toEqual({ status: 'ok' });
    expect(isReady).not.toHaveBeenCalled();
    await expect(health.ready(response)).resolves.toEqual({
      status: 'unavailable',
    });
    expect(isReady).toHaveBeenCalledWith(3000);
    expect(status).toHaveBeenCalledWith(503);
  });
  it('refuses readiness when shutdown starts', async () => {
    const work = new BackgroundWork();
    const isReady = vi.fn().mockResolvedValue(true);
    const health = new HealthController(
      { isReady } as unknown as PrismaService,
      work,
    );
    const status = vi.fn();
    const response = { status } as unknown as Response;
    await expect(health.ready(response)).resolves.toEqual({ status: 'ok' });
    await work.beforeApplicationShutdown();
    await expect(health.ready(response)).resolves.toEqual({
      status: 'unavailable',
    });
    expect(isReady).toHaveBeenCalledTimes(1);
    expect(status).toHaveBeenCalledWith(503);
  });
});
