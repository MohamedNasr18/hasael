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

export const { ObserveModule, ObserveInstrument } = createObserveModule();

const throttleTtlMs = Number(process.env.THROTTLE_TTL_MS ?? 60_000);
const throttleLimit = Number(process.env.THROTTLE_LIMIT ?? 100);

@Module({
  imports: [
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'Server',
    }),
    DatabaseModule,
    ConfigModule.forRoot({
      isGlobal: true,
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
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule { }

