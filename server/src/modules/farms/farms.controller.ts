import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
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
import { CreateFarmDto } from './dto/create-farm.dto.js';
import { QueryFarmsDto } from './dto/query-farms.dto.js';
import { UpdateFarmDto } from './dto/update-farm.dto.js';
import { FarmsService } from './farms.service.js';

@ApiTags('Farms')
@ApiCookieAuth('accessToken')
@Controller('farms')
@UseGuards(JwtAuthGuard, RolesGuard)
export class FarmsController {
  constructor(private readonly farms: FarmsService) {}

  // Writes act in the session's active role (assigned AND active).
  @Post()
  @Roles(Role.FARM_OWNER, Role.ADMIN)
  @UseGuards(ActiveRoleGuard)
  create(@CurrentUser('userId') userId: string, @Body() dto: CreateFarmDto) {
    return this.farms.create(userId, dto);
  }

  // Owners receive private finance, location and photo fields.
  @Get()
  @Header('Cache-Control', 'private, no-store')
  findAll(
    @Query() query: QueryFarmsDto,
    @CurrentUser('userId') userId: string,
  ) {
    return this.farms.findAll(query, userId);
  }

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  findOne(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser('userId') userId: string,
  ) {
    return this.farms.findOne(id, userId);
  }

  @Patch(':id')
  @Roles(Role.FARM_OWNER, Role.ADMIN)
  @UseGuards(ActiveRoleGuard)
  update(
    @CurrentUser('userId') userId: string,
    @CurrentUser('activeRole') activeRole: AuthenticatedUser['activeRole'],
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateFarmDto,
  ) {
    return this.farms.update(userId, id, dto, activeRole);
  }

  @Delete(':id')
  @Roles(Role.FARM_OWNER, Role.ADMIN)
  @UseGuards(ActiveRoleGuard)
  remove(
    @CurrentUser('userId') userId: string,
    @CurrentUser('activeRole') activeRole: AuthenticatedUser['activeRole'],
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.farms.remove(userId, id, activeRole);
  }
}
