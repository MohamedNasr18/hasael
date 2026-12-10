import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { Role, FarmType } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../database/prisma.service.js';
import { UserRolesService } from '../users/services/user-roles.service.js';
import { CreateFarmDto } from './dto/create-farm.dto.js';
import { QueryFarmsDto } from './dto/query-farms.dto.js';
import { UpdateFarmDto } from './dto/update-farm.dto.js';

const FARM_INCLUDE = {
  owner: {
    select: {
      id: true,
      fullName: true,
      avatarUrl: true,
    },
  },
} as const;

interface FarmWithOwner {
  id: string;
  ownerId: string;
  name: string;
  nameKey: string | null;
  description: string | null;
  country: string | null;
  city: string | null;
  address: string | null;
  sizeInHectares: unknown;
  farmType: FarmType;
  images: string[];
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  owner: {
    id: string;
    fullName: string;
    avatarUrl: string | null;
  };
}

/**
 * Case-insensitive uniqueness key for a farm name. `name` keeps the casing the
 * owner typed; `nameKey` is what the `(ownerId, nameKey)` unique index compares.
 */
function normalizeFarmName(name: string) {
  return name.trim().toLowerCase();
}

/**
 * Prisma raises P2002 for the `(ownerId, nameKey)` unique index. Translate it
 * to a clear 409 instead of the generic filter message.
 */
function isUniqueNameError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

/**
 * Shapes the public farm response. `nameKey` is an internal uniqueness key and
 * must never be exposed. `sizeInHectares` is a Prisma `Decimal`, which would
 * otherwise serialize as a string.
 */
function toFarmResponse(farm: FarmWithOwner) {
  return {
    id: farm.id,
    ownerId: farm.ownerId,
    name: farm.name,
    description: farm.description,
    country: farm.country,
    city: farm.city,
    address: farm.address,
    sizeInHectares:
      farm.sizeInHectares === null || farm.sizeInHectares === undefined
        ? null
        : Number(farm.sizeInHectares),
    farmType: farm.farmType,
    images: farm.images,
    deletedAt: farm.deletedAt,
    createdAt: farm.createdAt,
    updatedAt: farm.updatedAt,
    owner: farm.owner,
  };
}

/**
 * Farm CRUD.
 *
 * Route-level guards restrict writes to FARM_OWNER and ADMIN. This service
 * adds the ownership layer: a farm owner may only manage their own farms,
 * while an ADMIN may manage any farm.
 */
@Injectable()
export class FarmsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly userRoles: UserRolesService,
  ) {}

  async create(userId: string, dto: CreateFarmDto) {
    try {
      const farm = await this.prisma.farm.create({
        data: {
          ownerId: userId,
          name: dto.name,
          nameKey: normalizeFarmName(dto.name),
          description: dto.description,
          country: dto.country,
          city: dto.city,
          address: dto.address,
          sizeInHectares: dto.sizeInHectares,
          farmType: dto.farmType,
          images: dto.images,
        },
        include: FARM_INCLUDE,
      });

      return toFarmResponse(farm);
    } catch (error) {
      if (isUniqueNameError(error)) {
        throw new ConflictException('You already have a farm with this name');
      }
      throw error;
    }
  }

  async findAll(query: QueryFarmsDto) {
    const { page, limit, search, farmType, ownerId } = query;
    const where: Prisma.FarmWhereInput = { deletedAt: null };

    if (farmType) {
      where.farmType = farmType;
    }
    if (ownerId) {
      where.ownerId = ownerId;
    }
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { city: { contains: search, mode: 'insensitive' } },
        { country: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [farms, total] = await Promise.all([
      this.prisma.farm.findMany({
        where,
        include: FARM_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.farm.count({ where }),
    ]);

    return {
      items: farms.map(toFarmResponse),
      total,
      page,
      limit,
    };
  }

  async findOne(id: string) {
    const farm = await this.prisma.farm.findFirst({
      where: { id, deletedAt: null },
      include: FARM_INCLUDE,
    });

    if (!farm) {
      throw new NotFoundException('Farm not found');
    }

    return toFarmResponse(farm);
  }

  async update(userId: string, id: string, dto: UpdateFarmDto) {
    await this.getManageableFarm(userId, id);

    const data: Prisma.FarmUncheckedUpdateInput = {};
    if (dto.name !== undefined) {
      data.name = dto.name;
      data.nameKey = normalizeFarmName(dto.name);
    }
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.country !== undefined) data.country = dto.country;
    if (dto.city !== undefined) data.city = dto.city;
    if (dto.address !== undefined) data.address = dto.address;
    if (dto.sizeInHectares !== undefined) {
      data.sizeInHectares = dto.sizeInHectares;
    }
    if (dto.farmType !== undefined) data.farmType = dto.farmType;
    if (dto.images !== undefined) data.images = dto.images;

    if (Object.keys(data).length === 0) {
      throw new BadRequestException('No valid fields provided to update');
    }

    try {
      const farm = await this.prisma.farm.update({
        where: { id },
        data,
        include: FARM_INCLUDE,
      });

      return toFarmResponse(farm);
    } catch (error) {
      if (isUniqueNameError(error)) {
        throw new ConflictException('You already have a farm with this name');
      }
      throw error;
    }
  }

  async remove(userId: string, id: string) {
    await this.getManageableFarm(userId, id);

    await this.prisma.farm.update({
      where: { id },
      data: { deletedAt: new Date(), nameKey: null },
    });

    return { id, message: 'Farm deleted successfully' };
  }

  /**
   * Loads a live (not soft-deleted) farm and verifies the caller may manage it.
   * The owner always may; anyone else must have the ADMIN role assigned.
   */
  private async getManageableFarm(userId: string, id: string) {
    const farm = await this.prisma.farm.findFirst({
      where: { id, deletedAt: null },
    });

    if (!farm) {
      throw new NotFoundException('Farm not found');
    }

    if (farm.ownerId !== userId) {
      const isAdmin = await this.userRoles.hasRole(userId, Role.ADMIN);

      if (!isAdmin) {
        throw new ForbiddenException('You can only manage your own farms');
      }
    }

    return farm;
  }
}
