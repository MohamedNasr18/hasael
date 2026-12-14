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
import { CreateServiceRequestDto } from './dto/create-service-request.dto.js';
import { QueryServiceRequestsDto } from './dto/query-service-requests.dto.js';
import { RejectServiceRequestDto } from './dto/reject-service-request.dto.js';
import { ServiceRequestsService } from './service-requests.service.js';

@ApiTags('Service Requests')
@ApiCookieAuth('accessToken')
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class ServiceRequestsController {
  constructor(private readonly requests: ServiceRequestsService) {}

  @Post('service-listings/:listingId/requests')
  @Roles(Role.FARM_OWNER)
  create(
    @CurrentUser('userId') userId: string,
    @Param('listingId', new ParseUUIDPipe()) listingId: string,
    @Body() dto: CreateServiceRequestDto,
  ) {
    return this.requests.create(userId, listingId, dto);
  }

  @Get('service-requests/me')
  @Roles(Role.FARM_OWNER)
  listMine(
    @CurrentUser('userId') userId: string,
    @Query() query: QueryServiceRequestsDto,
  ) {
    return this.requests.listMine(userId, query);
  }

  @Get('service-requests/received')
  @Roles(Role.SERVICE_PROVIDER)
  listReceived(
    @CurrentUser('userId') userId: string,
    @Query() query: QueryServiceRequestsDto,
  ) {
    return this.requests.listReceived(userId, query);
  }

  @Get('service-requests/admin')
  @Roles(Role.ADMIN)
  listAll(@Query() query: QueryServiceRequestsDto) {
    return this.requests.listAll(query);
  }

  @Get('service-requests/:id')
  getOne(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.requests.getOne(userId, id);
  }

  @Post('service-requests/:id/cancel')
  @Roles(Role.FARM_OWNER)
  @HttpCode(HttpStatus.OK)
  cancel(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.requests.cancel(userId, id);
  }

  @Post('service-requests/:id/accept')
  @Roles(Role.SERVICE_PROVIDER)
  @HttpCode(HttpStatus.OK)
  accept(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.requests.accept(userId, id);
  }

  @Post('service-requests/:id/reject')
  @Roles(Role.SERVICE_PROVIDER)
  @HttpCode(HttpStatus.OK)
  reject(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RejectServiceRequestDto,
  ) {
    return this.requests.reject(userId, id, dto);
  }

  @Post('service-requests/:id/start')
  @Roles(Role.SERVICE_PROVIDER)
  @HttpCode(HttpStatus.OK)
  start(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.requests.start(userId, id);
  }

  @Post('service-requests/:id/complete')
  @Roles(Role.SERVICE_PROVIDER)
  @HttpCode(HttpStatus.OK)
  complete(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.requests.complete(userId, id);
  }
}
