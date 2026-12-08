import {
  Body,
  Controller,
  Get,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { Role } from '../../generated/prisma/enums.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { UpdateFarmOwnerProfileDto } from './dto/update-farm-owner-profile.dto.js';
import { UpdateInvestorProfileDto } from './dto/update-investor-profile.dto.js';
import { UpdateServiceProviderProfileDto } from './dto/update-service-provider-profile.dto.js';
import { FarmOwnerProfileService } from './profiles/farm-owner-profile.service.js';
import { InvestorProfileService } from './profiles/investor-profile.service.js';
import { ServiceProviderProfileService } from './profiles/service-provider-profile.service.js';

/**
 * Role-specific profile endpoints.
 *
 * `JwtAuthGuard` resolves the user from the access token and `RolesGuard`
 * enforces that the session is currently acting as the required role. The
 * user id always comes from the verified JWT, so users can only read/update
 * their own profiles.
 */
@Controller('users/me/profiles')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ProfilesController {
  constructor(
    private readonly investorProfile: InvestorProfileService,
    private readonly farmOwnerProfile: FarmOwnerProfileService,
    private readonly serviceProviderProfile: ServiceProviderProfileService,
  ) {}

  @Get('investor')
  @Roles(Role.INVESTOR)
  getInvestorProfile(@CurrentUser('userId') userId: string) {
    return this.investorProfile.get(userId);
  }

  @Patch('investor')
  @Roles(Role.INVESTOR)
  updateInvestorProfile(
    @CurrentUser('userId') userId: string,
    @Body() dto: UpdateInvestorProfileDto,
  ) {
    return this.investorProfile.update(userId, dto);
  }

  @Get('farm-owner')
  @Roles(Role.FARM_OWNER)
  getFarmOwnerProfile(@CurrentUser('userId') userId: string) {
    return this.farmOwnerProfile.get(userId);
  }

  @Patch('farm-owner')
  @Roles(Role.FARM_OWNER)
  updateFarmOwnerProfile(
    @CurrentUser('userId') userId: string,
    @Body() dto: UpdateFarmOwnerProfileDto,
  ) {
    return this.farmOwnerProfile.update(userId, dto);
  }

  @Get('service-provider')
  @Roles(Role.SERVICE_PROVIDER)
  getServiceProviderProfile(@CurrentUser('userId') userId: string) {
    return this.serviceProviderProfile.get(userId);
  }

  @Patch('service-provider')
  @Roles(Role.SERVICE_PROVIDER)
  updateServiceProviderProfile(
    @CurrentUser('userId') userId: string,
    @Body() dto: UpdateServiceProviderProfileDto,
  ) {
    return this.serviceProviderProfile.update(userId, dto);
  }
}
