import {
  Body,
  Controller,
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
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { Role } from '../../generated/prisma/enums.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { CreateServiceListingDto } from './dto/create-service-listing.dto.js';
import { QueryServiceListingsDto } from './dto/query-service-listings.dto.js';
import { RejectServiceListingDto } from './dto/reject-service-listing.dto.js';
import { UpdateServiceListingDto } from './dto/update-service-listing.dto.js';
import { ServiceListingsService } from './service-listings.service.js';

@ApiTags('Service Listings')
@ApiCookieAuth('accessToken')
@Controller('service-listings')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ServiceListingsController {
  constructor(private readonly listings: ServiceListingsService) {}

  @Post()
  @Roles(Role.SERVICE_PROVIDER)
  create(
    @CurrentUser('userId') userId: string,
    @Body() dto: CreateServiceListingDto,
  ) {
    return this.listings.create(userId, dto);
  }

  @Get()
  findPublic(@Query() query: QueryServiceListingsDto) {
    return this.listings.findPublic(query);
  }

  @Get('me')
  @Roles(Role.SERVICE_PROVIDER)
  findMine(
    @CurrentUser('userId') userId: string,
    @Query() query: QueryServiceListingsDto,
  ) {
    return this.listings.findMine(userId, query);
  }

  @Get('pending')
  @Roles(Role.ADMIN)
  findPending(@Query() query: QueryServiceListingsDto) {
    return this.listings.findPending(query);
  }

  @Get(':id')
  findOne(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.listings.findOne(userId, id);
  }

  @Patch(':id')
  @Roles(Role.SERVICE_PROVIDER)
  update(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateServiceListingDto,
  ) {
    return this.listings.update(userId, id, dto);
  }

  @Post(':id/submit')
  @Roles(Role.SERVICE_PROVIDER)
  @HttpCode(HttpStatus.OK)
  submit(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.listings.submit(userId, id);
  }

  @Post(':id/pause')
  @Roles(Role.SERVICE_PROVIDER)
  @HttpCode(HttpStatus.OK)
  pause(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.listings.pause(userId, id);
  }

  @Post(':id/activate')
  @Roles(Role.SERVICE_PROVIDER)
  @HttpCode(HttpStatus.OK)
  activate(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.listings.activate(userId, id);
  }

  @Post(':id/archive')
  @Roles(Role.SERVICE_PROVIDER)
  @HttpCode(HttpStatus.OK)
  archive(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.listings.archive(userId, id);
  }

  @Post(':id/approve')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  approve(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.listings.approve(userId, id);
  }

  @Post(':id/reject')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  reject(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RejectServiceListingDto,
  ) {
    return this.listings.reject(userId, id, dto);
  }
}
