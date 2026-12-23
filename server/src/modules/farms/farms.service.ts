import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { Role } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../database/prisma.service.js';
import { UserRolesService } from '../users/services/user-roles.service.js';
import { CreateFarmDto } from './dto/create-farm.dto.js';
import { FARM_AMOUNTS, farmFields } from './dto/farm-finance.dto.js';
import { QueryFarmsDto } from './dto/query-farms.dto.js';
import { UpdateFarmDto } from './dto/update-farm.dto.js';
import {
  galleryOrder,
  gallerySelect,
  presentFarmImage,
  publicGallery,
} from './farm-image-gallery.js';
import { draftFields } from './investment-opportunities.service.js';

const FARM_INCLUDE = {
  photos: { select: gallerySelect, orderBy: [...galleryOrder] },
  investmentOpportunities: {
    select: { id: true, title: true, status: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
  },
  owner: {
    select: {
      id: true,
      fullName: true,
      avatarUrl: true,
    },
  },
} satisfies Prisma.FarmInclude;

type FarmWithOwner = Prisma.FarmGetPayload<{ include: typeof FARM_INCLUDE }>;

function normalizeFarmName(name: string) {
  return name.trim().toLowerCase();
}

function isUniqueNameError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

type FarmAmounts = Partial<
  Record<(typeof FARM_AMOUNTS)[number], unknown> & { currency: unknown }
>;

/**
 * EGP is the only supported currency and describes the amounts. It is set when
 * at least one amount remains and cleared together with the last amount.
 */
function deriveCurrency(
  stored: FarmAmounts,
  changes: FarmAmounts,
): string | null | undefined {
  const merged = { ...stored, ...changes };
  const hasAmount = FARM_AMOUNTS.some(
    (key) => merged[key] !== null && merged[key] !== undefined,
  );
  if (!hasAmount) return stored.currency == null ? undefined : null;
  return merged.currency == null
    ? 'EGP'
    : (changes.currency as string | undefined);
}

function toFarmResponse(farm: FarmWithOwner, viewerId?: string) {
  const photos = farm.photos ?? [];
  return {
    ...publicGallery(photos),
    ...(viewerId === farm.ownerId && {
      photos: photos.map(presentFarmImage),
      investmentOpportunities: farm.investmentOpportunities,
      latitude: farm.latitude ?? null,
      longitude: farm.longitude ?? null,
      status: farm.status ?? null,
      crops: farm.crops ?? null,
      published: farm.published,
      currency: farm.currency ?? null,
      estimatedValue: farm.estimatedValue?.toString() ?? null,
      landPrice: farm.landPrice?.toString() ?? null,
      annualOperatingCosts: farm.annualOperatingCosts?.toString() ?? null,
      annualRevenue: farm.annualRevenue?.toString() ?? null,
    }),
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

@Injectable()
export class FarmsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly userRoles: UserRolesService,
  ) {}

  async create(userId: string, dto: CreateFarmDto) {
    if (dto.investment && dto.investmentAvailable !== true) {
      throw new BadRequestException(
        'Enable investment to create an opportunity',
      );
    }
    let investmentOpportunities:
      Prisma.InvestmentOpportunityCreateNestedManyWithoutFarmInput | undefined;
    if (dto.investmentAvailable) {
      if (!dto.investment)
        throw new BadRequestException('Investment details required');
      if (!(await this.userRoles.hasRole(userId, Role.FARM_OWNER))) {
        throw new ForbiddenException('Farm owner role required');
      }
      investmentOpportunities = { create: draftFields(dto.investment) };
    }
    try {
      const farm = await this.prisma.farm.create({
        data: {
          ...farmFields(dto),
          currency: deriveCurrency({}, farmFields(dto)) ?? undefined,
          published: dto.published === true,
          investmentOpportunities,
          ownerId: userId,
          name: dto.name,
          nameKey: normalizeFarmName(dto.name),
          description: dto.description,
          country: dto.country,
          city: dto.city,
          address: dto.address,
          latitude: dto.latitude,
          longitude: dto.longitude,
          sizeInHectares: dto.sizeInHectares,
          farmType: dto.farmType,
          images: dto.images,
        },
        include: FARM_INCLUDE,
      });

      return toFarmResponse(farm, userId);
    } catch (error) {
      if (isUniqueNameError(error)) {
        throw new ConflictException('You already have a farm with this name');
      }
      throw error;
    }
  }

  async findAll(query: QueryFarmsDto, viewerId?: string) {
    const { page, limit, search, farmType, ownerId } = query;
    const where: Prisma.FarmWhereInput = { deletedAt: null };

    if (farmType) {
      where.farmType = farmType;
    }
    if (ownerId) {
      where.ownerId = ownerId;
    }
    // Drafts are private: they only show up when the owner lists their own farms.
    if (ownerId === undefined || ownerId !== viewerId) {
      where.published = true;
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
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.farm.count({ where }),
    ]);

    return {
      items: farms.map((farm) => toFarmResponse(farm, viewerId)),
      total,
      page,
      limit,
    };
  }

  async findOne(id: string, viewerId?: string) {
    const farm = await this.prisma.farm.findFirst({
      where: { id, deletedAt: null },
      include: FARM_INCLUDE,
    });

    if (!farm) {
      throw new NotFoundException('Farm not found');
    }

    // A draft stays private: anyone but the owner sees it as missing.
    if (!farm.published && farm.ownerId !== viewerId) {
      throw new NotFoundException('Farm not found');
    }

    return toFarmResponse(farm, viewerId);
  }

  async update(
    userId: string,
    id: string,
    dto: UpdateFarmDto,
    activeRole?: Role | null,
  ) {
    const stored = await this.getManageableFarm(userId, id, activeRole);

    const data: Prisma.FarmUncheckedUpdateInput = farmFields(dto);
    if (dto.name !== undefined) {
      data.name = dto.name;
      data.nameKey = normalizeFarmName(dto.name);
    }
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.country !== undefined) data.country = dto.country;
    if (dto.city !== undefined) data.city = dto.city;
    if (dto.address !== undefined) data.address = dto.address;
    if (dto.latitude !== undefined && dto.longitude !== undefined) {
      data.latitude = dto.latitude;
      data.longitude = dto.longitude;
    }
    if (dto.sizeInHectares !== undefined) {
      data.sizeInHectares = dto.sizeInHectares;
    }
    if (dto.farmType !== undefined) data.farmType = dto.farmType;
    if (dto.images !== undefined) data.images = dto.images;
    if (dto.published !== undefined) data.published = dto.published;

    if (Object.keys(data).length === 0) {
      throw new BadRequestException('No valid fields provided to update');
    }
    const currency = deriveCurrency(stored, data as FarmAmounts);
    if (currency !== undefined) data.currency = currency;

    try {
      const farm = await this.prisma.farm.update({
        where: { id, deletedAt: null },
        data,
        include: FARM_INCLUDE,
      });

      return toFarmResponse(farm, userId);
    } catch (error) {
      if (isUniqueNameError(error)) {
        throw new ConflictException('You already have a farm with this name');
      }
      throw error;
    }
  }

  async remove(userId: string, id: string, activeRole?: Role | null) {
    await this.getManageableFarm(userId, id, activeRole);

    await this.prisma.farm.update({
      where: { id, deletedAt: null },
      data: { deletedAt: new Date(), nameKey: null },
    });

    return { id, message: 'Farm deleted successfully' };
  }

  // HTTP callers pass the session's active role: managing another user's farm
  // requires acting as ADMIN, not merely holding the ADMIN role.
  private async getManageableFarm(
    userId: string,
    id: string,
    activeRole?: Role | null,
  ) {
    const farm = await this.prisma.farm.findFirst({
      where: { id, deletedAt: null },
    });

    if (!farm) {
      throw new NotFoundException('Farm not found');
    }

    if (farm.ownerId !== userId) {
      const isAdmin =
        (activeRole === undefined || activeRole === Role.ADMIN) &&
        (await this.userRoles.hasRole(userId, Role.ADMIN));

      if (!isAdmin) {
        throw new ForbiddenException('You can only manage your own farms');
      }
    }

    return farm;
  }
}
