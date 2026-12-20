import { Global, Module } from '@nestjs/common';
import { BackgroundWork, LifecycleLogger } from './background-work.js';

@Global()
@Module({
  providers: [BackgroundWork, LifecycleLogger],
  exports: [BackgroundWork],
})
export class LifecycleModule {}
