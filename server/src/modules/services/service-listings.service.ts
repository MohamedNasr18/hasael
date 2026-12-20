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
import { decimalString } from '../../common/utils/decimal.js';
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

const PUBLISHED_STATUSES: ServiceListingStatus[] = [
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
    return this.findPage(
      { providerId: userId, ...this.filterWhere(query) },
      query,
    );
  }

  async findPublic(query: QueryServiceListingsDto) {
    return this.findPage(
      { status: ServiceListingStatus.ACTIVE, ...this.filterWhere(query) },
      query,
    );
  }

  async findPending(query: QueryServiceListingsDto) {
    return this.findPage(
      {
        status: ServiceListingStatus.PENDING_REVIEW,
        ...this.filterWhere(query),
      },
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

    const data = this.buildData(dto);

    if (PUBLISHED_STATUSES.includes(listing.status)) {
      this.assertReadyForReview({
        category: data.category ?? listing.category,
        pricingModel: data.pricingModel ?? listing.pricingModel,
        price: data.price !== undefined ? data.price : listing.price,
        coverageAreas: data.coverageAreas ?? listing.coverageAreas,
      });
    }

    const updated = await this.prisma.serviceListing.update({
      where: { id },
      data,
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

    return this.transition(
      listing,
      ServiceListingStatus.PENDING_REVIEW,
      { rejectionReason: null },
      'This listing is no longer a draft',
    );
  }

  async approve(adminId: string, id: string) {
    const listing = await this.getListingOrThrow(id);

    this.assertTransition(listing.status, ServiceListingStatus.ACTIVE);
    this.assertReadyForReview(listing);

    return this.transition(
      listing,
      ServiceListingStatus.ACTIVE,
      {
        reviewedById: adminId,
        reviewedAt: new Date(),
        rejectionReason: null,
        publishedAt: new Date(),
      },
      'Only a listing pending review can be approved',
    );
  }

  async reject(adminId: string, id: string, dto: RejectServiceListingDto) {
    const listing = await this.getListingOrThrow(id);

    this.assertTransition(listing.status, ServiceListingStatus.DRAFT);

    return this.transition(
      listing,
      ServiceListingStatus.DRAFT,
      {
        reviewedById: adminId,
        reviewedAt: new Date(),
        rejectionReason: dto.rejectionReason,
        publishedAt: null,
      },
      'Only a listing pending review can be rejected',
    );
  }

  async pause(userId: string, id: string) {
    return this.transitionOwn(
      userId,
      id,
      ServiceListingStatus.PAUSED,
      'Only an ACTIVE listing can be paused',
    );
  }

  async activate(userId: string, id: string) {
    return this.transitionOwn(
      userId,
      id,
      ServiceListingStatus.ACTIVE,
      'Only a PAUSED listing can be activated',
    );
  }

  async archive(userId: string, id: string) {
    return this.transitionOwn(
      userId,
      id,
      ServiceListingStatus.ARCHIVED,
      'This listing can no longer be archived',
    );
  }

  private async transitionOwn(
    userId: string,
    id: string,
    to: ServiceListingStatus,
    conflictMessage: string,
  ) {
    const listing = await this.getManagedListing(userId, id);

    this.assertTransition(listing.status, to);

    return this.transition(listing, to, {}, conflictMessage);
  }

  private async transition(
    listing: ServiceListingWithProvider,
    to: ServiceListingStatus,
    data: Prisma.ServiceListingUncheckedUpdateInput,
    conflictMessage: string,
  ) {
    const from = listing.status;

    const claimed = await this.prisma.serviceListing.updateMany({
      where: { id: listing.id, status: from },
      data: { ...data, status: to },
    });

    if (claimed.count === 0) {
      throw new ConflictException(conflictMessage);
    }

    return toListingResponse(await this.getListingOrThrow(listing.id));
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

  private assertTransition(
    from: ServiceListingStatus,
    to: ServiceListingStatus,
  ) {
    if (!ALLOWED_TRANSITIONS[from]?.includes(to)) {
      throw new ConflictException(`Cannot change status from ${from} to ${to}`);
    }
  }

  private assertReadyForReview(listing: {
    category: ServiceListingCategory | null;
    pricingModel: ServicePricingModel | null;
    price: Prisma.Decimal | string | null;
    coverageAreas: string[];
  }) {
    const missing: string[] = [];

    if (!listing.category) missing.push('category');
    if (!listing.pricingModel) missing.push('pricingModel');
    if (
      listing.pricingModel !== ServicePricingModel.QUOTE &&
      listing.price === null
    ) {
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
