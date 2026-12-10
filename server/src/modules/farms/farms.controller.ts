import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { Role } from '../../generated/prisma/enums.js';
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

  @Post()
  @Roles(Role.FARM_OWNER, Role.ADMIN)
  create(@CurrentUser('userId') userId: string, @Body() dto: CreateFarmDto) {
    return this.farms.create(userId, dto);
  }

  @Get()
  findAll(@Query() query: QueryFarmsDto) {
    return this.farms.findAll(query);
  }

  @Get(':id')
  findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.farms.findOne(id);
  }

  @Patch(':id')
  @Roles(Role.FARM_OWNER, Role.ADMIN)
  update(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateFarmDto,
  ) {
    return this.farms.update(userId, id, dto);
  }

  @Delete(':id')
  @Roles(Role.FARM_OWNER, Role.ADMIN)
  remove(
    @CurrentUser('userId') userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.farms.remove(userId, id);
  }
}
