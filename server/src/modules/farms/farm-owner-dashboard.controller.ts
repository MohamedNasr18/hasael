import {
  BadRequestException,
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  Injectable,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { Role } from '../../generated/prisma/enums.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import {
  QueryOwnerFarmsDto,
  QueryOwnerOpportunitiesDto,
} from './dto/query-farm-owner.dto.js';
import { FarmOwnerDashboardService } from './farm-owner-dashboard.service.js';
import {
  dashboardSchema,
  farmPage,
  opportunityPage,
} from './farm-owner-dashboard.schemas.js';

@Injectable()
export class ActiveFarmOwnerGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const { user } = context
      .switchToHttp()
      .getRequest<{ user?: AuthenticatedUser }>();
    return !!user?.userId && user.activeRole === Role.FARM_OWNER;
  }
}

@ApiTags('Farm Owner')
@ApiCookieAuth('accessToken')
@ApiUnauthorizedResponse({
  description: 'Missing or invalid access cookie or inactive session.',
})
@ApiForbiddenResponse({
  description:
    'FARM_OWNER must be both assigned and active in the authenticated session.',
})
@ApiBadRequestResponse({
  description: 'Invalid or unsupported query parameters.',
})
@ApiTooManyRequestsResponse({ description: 'Request rate limit exceeded.' })
@Controller('farm-owner')
@UseGuards(JwtAuthGuard, RolesGuard, ActiveFarmOwnerGuard)
@Roles(Role.FARM_OWNER)
export class FarmOwnerDashboardController {
  constructor(private readonly dashboardService: FarmOwnerDashboardService) {}
  @Get('dashboard')
  @ApiOperation({
    summary:
      'Owned portfolio totals and five most recent farms and opportunities',
    description:
      'Upcoming events include future OPEN deadlines and future harvest and planned end dates for OPEN or FULLY_SUBSCRIBED opportunities. Expired deadlines do not change status.',
  })
  @ApiOkResponse({ schema: dashboardSchema })
  dashboard(
    @CurrentUser('userId') id: string,
    @Query() query: Record<string, unknown>,
  ) {
    if (Object.keys(query).length)
      throw new BadRequestException('Dashboard accepts no query parameters');
    return this.dashboardService.dashboard(id);
  }
  @Get('farms')
  @ApiOperation({
    summary: 'List owned farms',
    description:
      'Search name, city or country. Pages start at 1. Total counts all matches. ID breaks sorting ties.',
  })
  @ApiOkResponse({ schema: farmPage })
  farms(@CurrentUser('userId') id: string, @Query() query: QueryOwnerFarmsDto) {
    return this.dashboardService.farms(id, query);
  }
  @Get('investment-opportunities')
  @ApiOperation({
    summary: 'List owned investment opportunities',
    description:
      'Search title. Pages start at 1. Total counts all matches. ID breaks sorting ties. Monetary figures represent commitments only.',
  })
  @ApiNotFoundResponse({ description: 'Farm is outside the live portfolio.' })
  @ApiOkResponse({ schema: opportunityPage })
  opportunities(
    @CurrentUser('userId') id: string,
    @Query() query: QueryOwnerOpportunitiesDto,
  ) {
    return this.dashboardService.opportunities(id, query);
  }
}
