import {
  BeforeApplicationShutdown,
  Injectable,
  Logger,
  OnApplicationShutdown,
} from '@nestjs/common';
import { integerSetting } from '../../config/environment.js';

/** Background jobs get this long to finish once shutdown starts. */
const JOB_DRAIN_MS = 20_000;

/**
 * Tracks the in-process background jobs (sweeps and cleanups). Once shutdown
 * starts, timers that still fire start no new work, and the running jobs get
 * a bounded time to finish before the database pool closes.
 */
@Injectable()
export class BackgroundWork implements BeforeApplicationShutdown {
  private readonly running = new Set<Promise<unknown>>();
  private stopping = false;

  get isStopping() {
    return this.stopping;
  }

  async run(job: () => Promise<unknown>): Promise<void> {
    if (this.stopping) return;
    const task = job();
    this.running.add(task);
    try {
      await task;
    } finally {
      this.running.delete(task);
    }
  }

  /** Returns false when jobs were still running after the drain time. */
  async beforeApplicationShutdown(): Promise<boolean> {
    this.stopping = true;
    if (this.running.size === 0) return true;
    let timer: NodeJS.Timeout | undefined;
    const finished = await Promise.race([
      Promise.allSettled([...this.running]).then(() => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), JOB_DRAIN_MS);
      }),
    ]);
    clearTimeout(timer);
    return finished;
  }
}

/**
 * Safe startup/shutdown summaries, and a watchdog so a stuck shutdown still
 * ends before the container's stop grace period (30 s).
 */
@Injectable()
export class LifecycleLogger
  implements BeforeApplicationShutdown, OnApplicationShutdown
{
  private readonly logger = new Logger('Lifecycle');

  beforeApplicationShutdown(signal?: string) {
    this.logger.log(`Shutdown started${signal ? ` (${signal})` : ''}`);
    if (signal) {
      const limit = integerSetting('SHUTDOWN_TIMEOUT_MS', 25_000);
      setTimeout(() => {
        this.logger.error(`Shutdown did not finish within ${limit} ms; exiting`);
        process.exit(1);
      }, limit).unref();
    }
  }

  onApplicationShutdown() {
    this.logger.log('Shutdown complete');
  }
}
