import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { ActiveRoleGuard } from '../../common/guards/active-role.guard.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { UserModule } from '../users/users.module.js';
import { InvestmentDetailsService } from './investment-details.service.js';
import { InvestmentDashboardService } from './investment-dashboard.service.js';
import { InvestmentSweeperService } from './investment-sweeper.service.js';
import { InvestmentsController } from './investments.controller.js';
import { InvestmentsService } from './investments.service.js';

@Module({
  imports: [ScheduleModule.forRoot(), UserModule],
  controllers: [InvestmentsController],
  providers: [
    InvestmentsService,
    InvestmentDashboardService,
    InvestmentDetailsService,
    InvestmentSweeperService,
    RolesGuard,
    ActiveRoleGuard,
  ],
  exports: [InvestmentsService],
})
export class InvestmentsModule {}
