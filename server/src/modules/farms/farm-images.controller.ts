import {
  Controller,
  Header,
  UseGuards,
  UseInterceptors,
  UploadedFiles,
  Query,
  ParseBoolPipe,
  DefaultValuePipe,
  Param,
  ParseUUIDPipe,
  Get,
  Post,
  Delete,
  Patch,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { Role } from '../../generated/prisma/enums.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { ActiveFarmOwnerGuard } from './farm-owner-dashboard.controller.js';
import {
  FarmImagesService,
  maxBytes,
  maxPhotos,
} from './farm-images.service.js';
@Controller('farms/:farmId/images')
@UseGuards(JwtAuthGuard, RolesGuard, ActiveFarmOwnerGuard)
@Roles(Role.FARM_OWNER)
export class FarmImagesController {
  constructor(private photos: FarmImagesService) {}
  @Post()
  @UseInterceptors(
    FilesInterceptor('images', maxPhotos, {
      limits: { fileSize: maxBytes, files: maxPhotos, fields: 0 },
    }),
  )
  upload(
    @CurrentUser('userId') owner: string,
    @Param('farmId', ParseUUIDPipe) farm: string,
    @UploadedFiles() files: Express.Multer.File[],
    @Query('cover', new DefaultValuePipe(false), ParseBoolPipe) cover: boolean,
  ) {
    return this.photos.upload(owner, farm, files, cover);
  }
  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  content(
    @CurrentUser('userId') owner: string,
    @Param('farmId', ParseUUIDPipe) farm: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.photos.content(owner, farm, id);
  }
  @Delete(':id')
  remove(
    @CurrentUser('userId') owner: string,
    @Param('farmId', ParseUUIDPipe) farm: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.photos.change(owner, farm, id, true);
  }
  @Patch(':id/cover')
  cover(
    @CurrentUser('userId') owner: string,
    @Param('farmId', ParseUUIDPipe) farm: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.photos.change(owner, farm, id, false);
  }
}
