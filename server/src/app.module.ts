import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { createObserveModule } from '@nestjs/observe';

import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { DatabaseModule } from './database/database.module.js';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './modules/auth/auth.module.js';
import { UserModule } from './modules/users/users.module.js';
import { FarmsModule } from './modules/farms/farms.module.js';
import { InvestmentsModule } from './modules/investments/investments.module.js';
import { PaymentsModule } from './modules/payments/payments.module.js';
import { ServicesModule } from './modules/services/services.module.js';
import { validateEnvironment } from './config/environment.js';
import { LifecycleModule } from './common/lifecycle/lifecycle.module.js';
import { HealthController } from './health/health.controller.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

const throttleTtlMs = Number(process.env.THROTTLE_TTL_MS ?? 60_000);
const throttleLimit = Number(process.env.THROTTLE_LIMIT ?? 100);

@Module({
  imports: [
    // Owner decision: NestJS Observe stays disabled and unlinked. With
    // `enabled: false` it sends nothing and starts no worker.
    ObserveModule.forRoot({
      enabled: false,
      serviceId: 'Server',
    }),
    LifecycleModule,
    DatabaseModule,
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnvironment,
    }),
    ThrottlerModule.forRoot({
      throttlers: [
        {
          name: 'default',
          ttl: Number.isFinite(throttleTtlMs) ? throttleTtlMs : 60_000,
          limit: Number.isFinite(throttleLimit) ? throttleLimit : 100,
        },
      ],
    }),
    AuthModule,
    UserModule,
    FarmsModule,
    InvestmentsModule,
    ServicesModule, PaymentsModule,
  ],
  controllers: [AppController, HealthController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule { }
