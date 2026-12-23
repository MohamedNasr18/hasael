import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { ActiveRoleGuard } from '../../common/guards/active-role.guard.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { Role } from '../../generated/prisma/enums.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { QueryPortfolioDto } from './dto/query-portfolio.dto.js';
import { QueryInvestmentsDto } from './dto/query-investments.dto.js';
import { ReserveInvestmentDto } from './dto/reserve-investment.dto.js';
import { InvestmentDetailsService } from './investment-details.service.js';
import { InvestmentsService } from './investments.service.js';
import {
  InvestmentDashboardService,
  type InvestmentDashboardOverview,
} from './investment-dashboard.service.js';

@ApiTags('Investments')
@ApiCookieAuth('accessToken')
@Controller('investments')
@UseGuards(JwtAuthGuard, RolesGuard)
export class InvestmentsController {
  constructor(
    private readonly investments: InvestmentsService,
    private readonly dashboard: InvestmentDashboardService,
    private readonly details: InvestmentDetailsService,
  ) {}

  @Post()
  @Roles(Role.INVESTOR)
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  reserve(
    @CurrentUser('userId') userId: string,
    @Body() dto: ReserveInvestmentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.investments.reserve(userId, dto, idempotencyKey);
  }

  @Get('me')
  @Roles(Role.INVESTOR)
  listMine(
    @CurrentUser('userId') userId: string,
    @Query() query: QueryInvestmentsDto,
  ) {
    return this.investments.listMine(userId, query);
  }

  @Get('me/dashboard')
  @UseGuards(ActiveRoleGuard)
  @Roles(Role.INVESTOR)
  @Header('Cache-Control', 'private, no-store')
  getDashboard(
    @CurrentUser('userId') userId: string,
  ): Promise<InvestmentDashboardOverview> {
    return this.dashboard.getOverview(userId);
  }

  @Get('me/opportunities/:opportunityId/allowance')
  @Roles(Role.INVESTOR)
  @Header('Cache-Control', 'private, no-store')
  getReservationAllowance(
    @CurrentUser('userId') userId: string,
    @Param('opportunityId', new ParseUUIDPipe()) opportunityId: string,
  ) {
    return this.investments.getReservationAllowance(userId, opportunityId);
  }

  @Get('me/portfolio')
  @UseGuards(ActiveRoleGuard)
  @Roles(Role.INVESTOR)
  @Header('Cache-Control', 'private, no-store')
  getPortfolio(
    @CurrentUser('userId') userId: string,
    @Query() query: QueryPortfolioDto,
  ) {
    return this.dashboard.getPortfolio(userId, query);
  }

  @Get('me/:id/details')
  @UseGuards(ActiveRoleGuard)
  @Roles(Role.INVESTOR)
  @Header('Cache-Control', 'private, no-store')
  getDetails(
    @CurrentUser('userId') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.details.getDetails(userId, id);
  }

  @Get('me/:id')
  @Roles(Role.INVESTOR)
  getMine(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.investments.getMine(userId, id);
  }

  @Post('me/:id/cancel')
  @Roles(Role.INVESTOR)
  @HttpCode(HttpStatus.OK)
  cancel(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.investments.cancel(userId, id);
  }

  @Get('received/:opportunityId')
  @Roles(Role.FARM_OWNER)
  listForOpportunity(
    @CurrentUser('userId') userId: string,
    @Param('opportunityId', new ParseUUIDPipe()) opportunityId: string,
    @Query() query: QueryInvestmentsDto,
  ) {
    return this.investments.listForOpportunity(userId, opportunityId, query);
  }

  @Get('admin')
  @Roles(Role.ADMIN)
  listAll(@Query() query: QueryInvestmentsDto) {
    return this.investments.listAll(query);
  }
}
