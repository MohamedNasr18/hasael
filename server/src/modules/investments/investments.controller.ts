import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { Role } from '../../generated/prisma/enums.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { QueryInvestmentsDto } from './dto/query-investments.dto.js';
import { ReserveInvestmentDto } from './dto/reserve-investment.dto.js';
import { InvestmentsService } from './investments.service.js';

@ApiTags('Investments')
@ApiCookieAuth('accessToken')
@Controller('investments')
@UseGuards(JwtAuthGuard, RolesGuard)
export class InvestmentsController {
  constructor(private readonly investments: InvestmentsService) {}

  @Post()
  @Roles(Role.INVESTOR)
  reserve(
    @CurrentUser('userId') userId: string,
    @Body() dto: ReserveInvestmentDto,
  ) {
    return this.investments.reserve(userId, dto);
  }

  @Get('me')
  @Roles(Role.INVESTOR)
  listMine(
    @CurrentUser('userId') userId: string,
    @Query() query: QueryInvestmentsDto,
  ) {
    return this.investments.listMine(userId, query);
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
