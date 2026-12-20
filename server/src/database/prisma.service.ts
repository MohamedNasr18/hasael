import {
  Injectable,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';

import { PrismaClient } from '../generated/prisma/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { integerSetting } from '../config/environment.js';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnApplicationShutdown
{
  private readonly pool: Pool;
  private readiness?: Promise<boolean>;

  constructor() {
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: integerSetting('DB_POOL_MAX', 10),
      connectionTimeoutMillis: integerSetting('DB_CONNECTION_TIMEOUT_MS', 5_000),
      idleTimeoutMillis: integerSetting('DB_IDLE_TIMEOUT_MS', 30_000),
      // Server-side limits, applied to every pooled session.
      statement_timeout: integerSetting('DB_STATEMENT_TIMEOUT_MS', 30_000),
      idle_in_transaction_session_timeout: integerSetting(
        'DB_IDLE_IN_TRANSACTION_TIMEOUT_MS',
        60_000,
      ),
    });

    const adapter = new PrismaPg(pool);

    super({ adapter });

    this.pool = pool;
  }

  async onModuleInit() {
    await this.$connect();
  }

  /**
   * Readiness probe: `SELECT 1`, answered within `timeoutMs`. Concurrent and
   * timed-out callers share the one probe in flight, so slow or repeated
   * checks never pile up database work; the probe itself is bounded by the
   * pool's connection and statement timeouts.
   */
  isReady(timeoutMs: number): Promise<boolean> {
    this.readiness ??= this.$queryRaw`SELECT 1`
      .then(
        () => true,
        () => false,
      )
      .finally(() => {
        this.readiness = undefined;
      });
    const probe = this.readiness;
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), timeoutMs);
      void probe.then((ready) => {
        clearTimeout(timer);
        resolve(ready);
      });
    });
  }

  /**
   * Runs after the HTTP server has stopped and in-flight requests finished, so
   * those requests keep their database connection during shutdown.
   */
  async onApplicationShutdown() {
    await this.$disconnect();
    await this.pool.end();
  }
}
