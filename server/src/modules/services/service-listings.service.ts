import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import {
  Role,
  ServiceListingCategory,
  ServiceListingStatus,
  ServicePricingModel,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../database/prisma.service.js';
import { ServiceProviderProfileService } from '../users/profiles/service-provider-profile.service.js';
import { UserRolesService } from '../users/services/user-roles.service.js';
import { CreateServiceListingDto } from './dto/create-service-listing.dto.js';
import { QueryServiceListingsDto } from './dto/query-service-listings.dto.js';
import { RejectServiceListingDto } from './dto/reject-service-listing.dto.js';
import { UpdateServiceListingDto } from './dto/update-service-listing.dto.js';

const ALLOWED_TRANSITIONS: Record<
  ServiceListingStatus,
  ServiceListingStatus[]
> = {
  [ServiceListingStatus.DRAFT]: [
    ServiceListingStatus.PENDING_REVIEW,
    ServiceListingStatus.ARCHIVED,
  ],
  [ServiceListingStatus.PENDING_REVIEW]: [
    ServiceListingStatus.ACTIVE,
    ServiceListingStatus.DRAFT,
    ServiceListingStatus.ARCHIVED,
  ],
  [ServiceListingStatus.ACTIVE]: [
    ServiceListingStatus.PAUSED,
    ServiceListingStatus.ARCHIVED,
  ],
  [ServiceListingStatus.PAUSED]: [
    ServiceListingStatus.ACTIVE,
    ServiceListingStatus.ARCHIVED,
  ],
  [ServiceListingStatus.ARCHIVED]: [],
};

const EDITABLE_STATUSES: ServiceListingStatus[] = [
  ServiceListingStatus.DRAFT,
  ServiceListingStatus.ACTIVE,
  ServiceListingStatus.PAUSED,
];

const LISTING_INCLUDE = {
  provider: { select: { id: true, fullName: true } },
} as const;

interface ServiceListingData {
  title?: string;
  description?: string;
  category?: ServiceListingCategory;
  pricingModel?: ServicePricingModel;
  price?: string | null;
  currency?: string;
  coverageAreas?: string[];
}

interface ServiceListingWithProvider {
  id: string;
  providerId: string;
  title: string;
  description: string | null;
  category: ServiceListingCategory | null;
  pricingModel: ServicePricingModel | null;
  price: Prisma.Decimal | null;
  currency: string;
  coverageAreas: string[];
  status: ServiceListingStatus;
  reviewedById: string | null;
  reviewedAt: Date | null;
  rejectionReason: string | null;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  provider: { id: string; fullName: string };
}

function decimalString(value: Prisma.Decimal | null): string | null {
  return value === null || value === undefined
    ? null
    : new Prisma.Decimal(value).toFixed(2);
}

function toListingResponse(listing: ServiceListingWithProvider) {
  return {
    id: listing.id,
    providerId: listing.providerId,
    title: listing.title,
    description: listing.description,
    category: listing.category,
    pricingModel: listing.pricingModel,
    price: decimalString(listing.price),
    currency: listing.currency,
    coverageAreas: listing.coverageAreas,
    status: listing.status,
    reviewedAt: listing.reviewedAt,
    rejectionReason: listing.rejectionReason,
    publishedAt: listing.publishedAt,
    provider: listing.provider,
    createdAt: listing.createdAt,
    updatedAt: listing.updatedAt,
  };
}

@Injectable()
export class ServiceListingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly userRoles: UserRolesService,
    private readonly profiles: ServiceProviderProfileService,
  ) {}

  async create(userId: string, dto: CreateServiceListingDto) {
    const listing = await this.prisma.serviceListing.create({
      data: {
        ...this.buildData(dto),
        title: dto.title,
        providerId: userId,
        status: ServiceListingStatus.DRAFT,
      },
      include: LISTING_INCLUDE,
    });

    return toListingResponse(listing);
  }

  async findMine(userId: string, query: QueryServiceListingsDto) {
    return this.findPage({ providerId: userId, ...this.filterWhere(query) }, query);
  }

  async findPublic(query: QueryServiceListingsDto) {
    return this.findPage(
      { status: ServiceListingStatus.ACTIVE, ...this.filterWhere(query) },
      query,
    );
  }

  async findPending(query: QueryServiceListingsDto) {
    return this.findPage(
      { status: ServiceListingStatus.PENDING_REVIEW, ...this.filterWhere(query) },
      query,
    );
  }

  async findOne(userId: string, id: string) {
    const listing = await this.getListingOrThrow(id);

    await this.assertCanView(userId, listing);

    return toListingResponse(listing);
  }

  async update(userId: string, id: string, dto: UpdateServiceListingDto) {
    const listing = await this.getManagedListing(userId, id);

    if (Object.keys(dto).length === 0) {
      throw new BadRequestException('No valid fields provided to update');
    }

    if (!EDITABLE_STATUSES.includes(listing.status)) {
      throw new ConflictException(
        `Listings in status ${listing.status} cannot be edited`,
      );
    }

    const updated = await this.prisma.serviceListing.update({
      where: { id },
      data: this.buildData(dto),
      include: LISTING_INCLUDE,
    });

    return toListingResponse(updated);
  }

  async submit(userId: string, id: string) {
    const listing = await this.getManagedListing(userId, id);

    this.assertTransition(listing.status, ServiceListingStatus.PENDING_REVIEW);

    const completion = await this.profiles.getCompletion(userId);

    if (!completion.isCompleted) {
      throw new ForbiddenException(
        completion.missingFields.length > 0
          ? `Complete your service provider profile before submitting a listing. Missing: ${completion.missingFields.join(', ')}`
          : 'Complete your service provider profile before submitting a listing',
      );
    }

    this.assertReadyForReview(listing);

    const updated = await this.prisma.serviceListing.update({
      where: { id },
      data: { status: ServiceListingStatus.PENDING_REVIEW },
      include: LISTING_INCLUDE,
    });

    return toListingResponse(updated);
  }

  async approve(adminId: string, id: string) {
    const listing = await this.getListingOrThrow(id);

    this.assertTransition(listing.status, ServiceListingStatus.ACTIVE);
    this.assertReadyForReview(listing);

    const updated = await this.prisma.serviceListing.update({
      where: { id },
      data: {
        status: ServiceListingStatus.ACTIVE,
        reviewedById: adminId,
        reviewedAt: new Date(),
        rejectionReason: null,
        publishedAt: new Date(),
      },
      include: LISTING_INCLUDE,
    });

    return toListingResponse(updated);
  }

  async reject(adminId: string, id: string, dto: RejectServiceListingDto) {
    const listing = await this.getListingOrThrow(id);

    this.assertTransition(listing.status, ServiceListingStatus.DRAFT);

    const updated = await this.prisma.serviceListing.update({
      where: { id },
      data: {
        status: ServiceListingStatus.DRAFT,
        reviewedById: adminId,
        reviewedAt: new Date(),
        rejectionReason: dto.rejectionReason,
        publishedAt: null,
      },
      include: LISTING_INCLUDE,
    });

    return toListingResponse(updated);
  }

  async pause(userId: string, id: string) {
    return this.transitionOwn(userId, id, ServiceListingStatus.PAUSED);
  }

  async activate(userId: string, id: string) {
    return this.transitionOwn(userId, id, ServiceListingStatus.ACTIVE);
  }

  async archive(userId: string, id: string) {
    return this.transitionOwn(userId, id, ServiceListingStatus.ARCHIVED);
  }

  private async transitionOwn(
    userId: string,
    id: string,
    to: ServiceListingStatus,
  ) {
    const listing = await this.getManagedListing(userId, id);

    this.assertTransition(listing.status, to);

    const updated = await this.prisma.serviceListing.update({
      where: { id },
      data: { status: to },
      include: LISTING_INCLUDE,
    });

    return toListingResponse(updated);
  }

  private filterWhere(
    query: QueryServiceListingsDto,
  ): Prisma.ServiceListingWhereInput {
    const where: Prisma.ServiceListingWhereInput = {};

    if (query.category) where.category = query.category;
    if (query.pricingModel) where.pricingModel = query.pricingModel;
    if (query.coverageArea) where.coverageAreas = { has: query.coverageArea };

    return where;
  }

  private async findPage(
    where: Prisma.ServiceListingWhereInput,
    query: QueryServiceListingsDto,
  ) {
    const { page, limit } = query;

    const [listings, total] = await Promise.all([
      this.prisma.serviceListing.findMany({
        where,
        include: LISTING_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.serviceListing.count({ where }),
    ]);

    return {
      items: listings.map(toListingResponse),
      total,
      page,
      limit,
    };
  }

  private async assertCanView(
    userId: string,
    listing: ServiceListingWithProvider,
  ) {
    if (listing.status === ServiceListingStatus.ACTIVE) return;
    if (listing.providerId === userId) return;

    const isAdmin = await this.userRoles.hasRole(userId, Role.ADMIN);
    // Hide non-public listings instead of revealing that they exist.
    if (!isAdmin) {
      throw new NotFoundException('Service listing not found');
    }
  }

  private async getManagedListing(userId: string, id: string) {
    const listing = await this.getListingOrThrow(id);

    if (listing.providerId !== userId) {
      throw new ForbiddenException(
        'You can only manage your own service listings',
      );
    }

    return listing;
  }

  private async getListingOrThrow(id: string) {
    const listing = await this.prisma.serviceListing.findUnique({
      where: { id },
      include: LISTING_INCLUDE,
    });

    if (!listing) {
      throw new NotFoundException('Service listing not found');
    }

    return listing;
  }

  private assertTransition(from: ServiceListingStatus, to: ServiceListingStatus) {
    if (!ALLOWED_TRANSITIONS[from]?.includes(to)) {
      throw new ConflictException(`Cannot change status from ${from} to ${to}`);
    }
  }

  /// Full validation, run when a draft is submitted for review (and again on
  /// approval as a safety net).
  private assertReadyForReview(listing: ServiceListingWithProvider) {
    const missing: string[] = [];

    if (!listing.title) missing.push('title');
    if (!listing.category) missing.push('category');
    if (!listing.pricingModel) missing.push('pricingModel');
    if (listing.pricingModel !== ServicePricingModel.QUOTE && listing.price === null) {
      missing.push('price');
    }
    if (listing.coverageAreas.length === 0) missing.push('coverageAreas');

    if (missing.length > 0) {
      throw new BadRequestException(
        `Missing required fields: ${missing.join(', ')}`,
      );
    }
  }

  private buildData(
    dto: CreateServiceListingDto | UpdateServiceListingDto,
  ): ServiceListingData {
    const data: ServiceListingData = {};

    if (dto.title !== undefined) data.title = dto.title;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.category !== undefined) data.category = dto.category;
    if (dto.pricingModel !== undefined) data.pricingModel = dto.pricingModel;
    if (dto.currency !== undefined) data.currency = dto.currency;
    if (dto.coverageAreas !== undefined) {
      data.coverageAreas = dto.coverageAreas;
    }

    if (dto.pricingModel === ServicePricingModel.QUOTE) {
      data.price = null;
    } else if (dto.price !== undefined) {
      data.price = dto.price;
    }

    return data;
  }
}
