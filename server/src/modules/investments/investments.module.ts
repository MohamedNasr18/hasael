import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { UserModule } from '../users/users.module.js';
import { InvestmentSweeperService } from './investment-sweeper.service.js';
import { InvestmentsController } from './investments.controller.js';
import { InvestmentsService } from './investments.service.js';

@Module({
  imports: [ScheduleModule.forRoot(), UserModule],
  controllers: [InvestmentsController],
  providers: [InvestmentsService, InvestmentSweeperService, RolesGuard],
  exports: [InvestmentsService],
})
export class InvestmentsModule {}
