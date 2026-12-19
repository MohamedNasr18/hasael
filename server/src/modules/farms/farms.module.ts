import {
  ActiveFarmOwnerGuard,
  FarmOwnerDashboardController,
} from './farm-owner-dashboard.controller.js';
import { FarmOwnerDashboardService } from './farm-owner-dashboard.service.js';
import { CatalogController } from './catalog.controller.js';
import { CatalogService } from './catalog.service.js';
import { CloudinaryService } from './cloudinary.service.js';
import { FarmImagesController } from './farm-images.controller.js';
import { FarmImagesService } from './farm-images.service.js';
import { Module } from '@nestjs/common';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { UserModule } from '../users/users.module.js';
import { FarmsController } from './farms.controller.js';
import { FarmsService } from './farms.service.js';
import { InvestmentOpportunitiesController } from './investment-opportunities.controller.js';
import { InvestmentOpportunitiesService } from './investment-opportunities.service.js';

@Module({
  imports: [UserModule],
  controllers: [
    FarmImagesController,
    FarmsController,
    FarmOwnerDashboardController,
    CatalogController,
    InvestmentOpportunitiesController,
  ],
  providers: [
    FarmsService,
    FarmOwnerDashboardService,
    ActiveFarmOwnerGuard,
    CatalogService,
    InvestmentOpportunitiesService,
    FarmImagesService,
    CloudinaryService,
    RolesGuard,
  ],
})
export class FarmsModule {}
