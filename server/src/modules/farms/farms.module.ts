import { Module } from '@nestjs/common';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { UserModule } from '../users/users.module.js';
import { FarmsController } from './farms.controller.js';
import { FarmsService } from './farms.service.js';
import { InvestmentOpportunitiesController } from './investment-opportunities.controller.js';
import { InvestmentOpportunitiesService } from './investment-opportunities.service.js';

@Module({
  imports: [UserModule],
  controllers: [FarmsController, InvestmentOpportunitiesController],
  providers: [FarmsService, InvestmentOpportunitiesService, RolesGuard],
})
export class FarmsModule {}
