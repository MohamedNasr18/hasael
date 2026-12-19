import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { ActiveRoleGuard } from '../../common/guards/active-role.guard.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { Role } from '../../generated/prisma/enums.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { CreateInvestmentOpportunityDto } from './dto/create-investment-opportunity.dto.js';
import { QueryInvestmentOpportunitiesDto } from './dto/query-investment-opportunities.dto.js';
import { RejectInvestmentOpportunityDto } from './dto/reject-investment-opportunity.dto.js';
import { UpdateInvestmentOpportunityDto } from './dto/update-investment-opportunity.dto.js';
import { InvestmentOpportunitiesService } from './investment-opportunities.service.js';

@ApiTags('Investment Opportunities')
@ApiCookieAuth('accessToken')
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class InvestmentOpportunitiesController {
  constructor(private readonly opportunities: InvestmentOpportunitiesService) {}

  @Post('farms/:farmId/investment-opportunities')
  @Roles(Role.FARM_OWNER)
  @UseGuards(ActiveRoleGuard)
  create(
    @CurrentUser('userId') userId: string,
    @Param('farmId', new ParseUUIDPipe()) farmId: string,
    @Body() dto: CreateInvestmentOpportunityDto,
  ) {
    return this.opportunities.create(userId, farmId, dto);
  }

  @Get('farms/:farmId/investment-opportunities')
  findAllForFarm(
    @CurrentUser('userId') userId: string,
    @Param('farmId', new ParseUUIDPipe()) farmId: string,
    @Query() query: QueryInvestmentOpportunitiesDto,
  ) {
    return this.opportunities.findAllForFarm(userId, farmId, query);
  }

  @Get('investment-opportunities/pending')
  @Roles(Role.ADMIN)
  findPending(@Query() query: QueryInvestmentOpportunitiesDto) {
    return this.opportunities.findPending(query);
  }

  @Get('investment-opportunities/:id')
  findOne(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.opportunities.findOne(userId, id);
  }

  @Patch('investment-opportunities/:id')
  @Roles(Role.FARM_OWNER)
  @UseGuards(ActiveRoleGuard)
  update(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateInvestmentOpportunityDto,
  ) {
    return this.opportunities.update(userId, id, dto);
  }

  @Delete('investment-opportunities/:id')
  @Roles(Role.FARM_OWNER)
  @UseGuards(ActiveRoleGuard)
  remove(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.opportunities.remove(userId, id);
  }

  @Post('investment-opportunities/:id/submit')
  @Roles(Role.FARM_OWNER)
  @UseGuards(ActiveRoleGuard)
  @HttpCode(HttpStatus.OK)
  submit(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.opportunities.submit(userId, id);
  }

  @Post('investment-opportunities/:id/approve')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  approve(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.opportunities.approve(userId, id);
  }

  @Post('investment-opportunities/:id/reject')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  reject(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RejectInvestmentOpportunityDto,
  ) {
    return this.opportunities.reject(userId, id, dto);
  }

  @Post('investment-opportunities/:id/close')
  @Roles(Role.FARM_OWNER, Role.ADMIN)
  @UseGuards(ActiveRoleGuard)
  @HttpCode(HttpStatus.OK)
  close(
    @CurrentUser('userId') userId: string,
    @CurrentUser('activeRole') activeRole: AuthenticatedUser['activeRole'],
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.opportunities.close(userId, id, activeRole);
  }

  @Post('investment-opportunities/:id/cancel')
  @Roles(Role.FARM_OWNER, Role.ADMIN)
  @UseGuards(ActiveRoleGuard)
  @HttpCode(HttpStatus.OK)
  cancel(
    @CurrentUser('userId') userId: string,
    @CurrentUser('activeRole') activeRole: AuthenticatedUser['activeRole'],
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.opportunities.cancel(userId, id, activeRole);
  }
}
