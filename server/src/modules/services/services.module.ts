import { Module } from '@nestjs/common';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { UserModule } from '../users/users.module.js';
import { ServiceListingsController } from './service-listings.controller.js';
import { ServiceListingsService } from './service-listings.service.js';
import { ServiceRequestsController } from './service-requests.controller.js';
import { ServiceRequestsService } from './service-requests.service.js';

@Module({
  imports: [UserModule],
  controllers: [ServiceListingsController, ServiceRequestsController],
  providers: [ServiceListingsService, ServiceRequestsService, RolesGuard],
})
export class ServicesModule {}
