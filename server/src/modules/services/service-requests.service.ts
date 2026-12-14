import {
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
  ServiceRequestStatus,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../database/prisma.service.js';
import { UserRolesService } from '../users/services/user-roles.service.js';
import { CreateServiceRequestDto } from './dto/create-service-request.dto.js';
import { QueryServiceRequestsDto } from './dto/query-service-requests.dto.js';
import { RejectServiceRequestDto } from './dto/reject-service-request.dto.js';

const ALLOWED_TRANSITIONS: Record<
  ServiceRequestStatus,
  ServiceRequestStatus[]
> = {
  [ServiceRequestStatus.REQUESTED]: [
    ServiceRequestStatus.ACCEPTED,
    ServiceRequestStatus.REJECTED,
    ServiceRequestStatus.CANCELLED,
  ],
  [ServiceRequestStatus.ACCEPTED]: [
    ServiceRequestStatus.IN_PROGRESS,
    ServiceRequestStatus.CANCELLED,
  ],
  [ServiceRequestStatus.REJECTED]: [],
  [ServiceRequestStatus.CANCELLED]: [],
  [ServiceRequestStatus.IN_PROGRESS]: [ServiceRequestStatus.COMPLETED],
  [ServiceRequestStatus.COMPLETED]: [],
};

const ACTIVE_REQUEST_STATUSES: ServiceRequestStatus[] = [
  ServiceRequestStatus.REQUESTED,
  ServiceRequestStatus.ACCEPTED,
  ServiceRequestStatus.IN_PROGRESS,
];

/// Contact details are only shared once a request has been accepted.
const CONTACT_STATUSES: ServiceRequestStatus[] = [
  ServiceRequestStatus.ACCEPTED,
  ServiceRequestStatus.IN_PROGRESS,
  ServiceRequestStatus.COMPLETED,
];

const REQUEST_INCLUDE = {
  listing: {
    select: {
      id: true,
      title: true,
      category: true,
      pricingModel: true,
      price: true,
      currency: true,
    },
  },
  farm: { select: { id: true, name: true } },
  requester: {
    select: { id: true, fullName: true, phone: true, email: true },
  },
  provider: {
    select: { id: true, fullName: true, phone: true, email: true },
  },
} as const;

interface ServiceRequestWithRelations {
  id: string;
  listingId: string;
  farmId: string;
  requesterId: string;
  providerId: string;
  message: string | null;
  preferredStartDate: Date | null;
  quantity: Prisma.Decimal | null;
  priceSnapshot: Prisma.Decimal | null;
  pricingModelSnapshot: ServicePricingModel;
  estimatedTotal: Prisma.Decimal | null;
  status: ServiceRequestStatus;
  rejectionReason: string | null;
  respondedAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  listing: {
    id: string;
    title: string;
    category: ServiceListingCategory | null;
    pricingModel: ServicePricingModel | null;
    price: Prisma.Decimal | null;
    currency: string;
  };
  farm: { id: string; name: string };
  requester: {
    id: string;
    fullName: string;
    phone: string | null;
    email: string;
  };
  provider: {
    id: string;
    fullName: string;
    phone: string | null;
    email: string;
  };
}

function decimalString(value: Prisma.Decimal | null): string | null {
  return value === null || value === undefined
    ? null
    : new Prisma.Decimal(value).toFixed(2);
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

function contact(
  user: ServiceRequestWithRelations['requester'],
  includeContact: boolean,
) {
  return includeContact
    ? {
        id: user.id,
        fullName: user.fullName,
        phone: user.phone,
        email: user.email,
      }
    : { id: user.id, fullName: user.fullName };
}

function toRequestResponse(request: ServiceRequestWithRelations) {
  const includeContact = CONTACT_STATUSES.includes(request.status);

  return {
    id: request.id,
    listingId: request.listingId,
    farmId: request.farmId,
    requesterId: request.requesterId,
    providerId: request.providerId,
    message: request.message,
    preferredStartDate: request.preferredStartDate,
    quantity: decimalString(request.quantity),
    priceSnapshot: decimalString(request.priceSnapshot),
    pricingModelSnapshot: request.pricingModelSnapshot,
    estimatedTotal: decimalString(request.estimatedTotal),
    status: request.status,
    rejectionReason: request.rejectionReason,
    respondedAt: request.respondedAt,
    completedAt: request.completedAt,
    cancelledAt: request.cancelledAt,
    listing: {
      ...request.listing,
      price: decimalString(request.listing.price),
    },
    farm: request.farm,
    requester: contact(request.requester, includeContact),
    provider: contact(request.provider, includeContact),
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
  };
}

@Injectable()
export class ServiceRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly userRoles: UserRolesService,
  ) {}

  async create(
    requesterId: string,
    listingId: string,
    dto: CreateServiceRequestDto,
  ) {
    const listing = await this.prisma.serviceListing.findUnique({
      where: { id: listingId },
      select: {
        id: true,
        providerId: true,
        status: true,
        pricingModel: true,
        price: true,
      },
    });

    if (!listing) {
      throw new NotFoundException('Service listing not found');
    }

    if (listing.status !== ServiceListingStatus.ACTIVE) {
      throw new ConflictException(
        'This service listing is not accepting requests',
      );
    }

    if (listing.providerId === requesterId) {
      throw new ForbiddenException(
        'You cannot request your own service listing',
      );
    }

    const farm = await this.prisma.farm.findFirst({
      where: { id: dto.farmId, deletedAt: null },
      select: { id: true, ownerId: true },
    });

    if (!farm) {
      throw new NotFoundException('Farm not found');
    }

    if (farm.ownerId !== requesterId) {
      throw new ForbiddenException(
        'You can only request services for your own farms',
      );
    }

    // An ACTIVE listing always has a pricing model (submit enforces it).
    if (listing.pricingModel === null) {
      throw new ConflictException(
        'This service listing is not accepting requests',
      );
    }

    const pricingModelSnapshot = listing.pricingModel;
    const priceSnapshot = listing.price;
    const quantity =
      dto.quantity !== undefined ? new Prisma.Decimal(dto.quantity) : null;

    const estimatedTotal =
      pricingModelSnapshot === ServicePricingModel.QUOTE ||
      priceSnapshot === null ||
      quantity === null
        ? null
        : new Prisma.Decimal(priceSnapshot).mul(quantity);

    const existing = await this.prisma.serviceRequest.findFirst({
      where: {
        listingId,
        farmId: dto.farmId,
        requesterId,
        status: { in: ACTIVE_REQUEST_STATUSES },
      },
      select: { id: true },
    });

    if (existing) {
      throw new ConflictException(
        'You already have an active request for this listing and farm',
      );
    }

    try {
      const request = await this.prisma.serviceRequest.create({
        data: {
          listingId,
          farmId: dto.farmId,
          requesterId,
          providerId: listing.providerId,
          message: dto.message,
          preferredStartDate: dto.preferredStartDate,
          quantity,
          priceSnapshot,
          pricingModelSnapshot,
          estimatedTotal,
          status: ServiceRequestStatus.REQUESTED,
        },
        include: REQUEST_INCLUDE,
      });

      return toRequestResponse(request);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          'You already have an active request for this listing and farm',
        );
      }
      throw error;
    }
  }

  async listMine(requesterId: string, query: QueryServiceRequestsDto) {
    return this.findPage({ requesterId, ...this.filterWhere(query) }, query);
  }

  async listReceived(providerId: string, query: QueryServiceRequestsDto) {
    return this.findPage({ providerId, ...this.filterWhere(query) }, query);
  }

  async listAll(query: QueryServiceRequestsDto) {
    return this.findPage(this.filterWhere(query), query);
  }

  async getOne(userId: string, id: string) {
    const request = await this.getByIdOrThrow(id);

    await this.assertCanView(userId, request);

    return toRequestResponse(request);
  }

  async cancel(requesterId: string, id: string) {
    const request = await this.getByIdOrThrow(id);

    if (request.requesterId !== requesterId) {
      throw new NotFoundException('Service request not found');
    }

    return this.transition(
      request,
      ServiceRequestStatus.CANCELLED,
      { cancelledAt: new Date() },
      'Only a REQUESTED or ACCEPTED request can be cancelled',
    );
  }

  async accept(providerId: string, id: string) {
    const request = await this.getProviderRequest(providerId, id);

    return this.transition(
      request,
      ServiceRequestStatus.ACCEPTED,
      { respondedAt: new Date() },
      'Only a REQUESTED request can be accepted',
    );
  }

  async reject(providerId: string, id: string, dto: RejectServiceRequestDto) {
    const request = await this.getProviderRequest(providerId, id);

    return this.transition(
      request,
      ServiceRequestStatus.REJECTED,
      { respondedAt: new Date(), rejectionReason: dto.rejectionReason },
      'Only a REQUESTED request can be rejected',
    );
  }

  async start(providerId: string, id: string) {
    const request = await this.getProviderRequest(providerId, id);

    return this.transition(
      request,
      ServiceRequestStatus.IN_PROGRESS,
      {},
      'Only an ACCEPTED request can be started',
    );
  }

  async complete(providerId: string, id: string) {
    const request = await this.getProviderRequest(providerId, id);

    return this.transition(
      request,
      ServiceRequestStatus.COMPLETED,
      { completedAt: new Date() },
      'Only an IN_PROGRESS request can be completed',
    );
  }

  private async transition(
    request: ServiceRequestWithRelations,
    to: ServiceRequestStatus,
    data: Prisma.ServiceRequestUncheckedUpdateInput,
    conflictMessage: string,
  ) {
    const from = request.status;

    this.assertTransition(from, to);

    // Atomic conditional update: only the caller that sees `from` still in
    // place wins, so double clicks and concurrent calls cannot skip a state.
    const claimed = await this.prisma.serviceRequest.updateMany({
      where: { id: request.id, status: from },
      data: { ...data, status: to },
    });

    if (claimed.count === 0) {
      throw new ConflictException(conflictMessage);
    }

    return toRequestResponse(await this.getByIdOrThrow(request.id));
  }

  private filterWhere(
    query: QueryServiceRequestsDto,
  ): Prisma.ServiceRequestWhereInput {
    const where: Prisma.ServiceRequestWhereInput = {};

    if (query.status) where.status = query.status;
    if (query.listingId) where.listingId = query.listingId;

    return where;
  }

  private async findPage(
    where: Prisma.ServiceRequestWhereInput,
    query: QueryServiceRequestsDto,
  ) {
    const { page, limit } = query;

    const [requests, total] = await Promise.all([
      this.prisma.serviceRequest.findMany({
        where,
        include: REQUEST_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.serviceRequest.count({ where }),
    ]);

    return {
      items: requests.map(toRequestResponse),
      total,
      page,
      limit,
    };
  }

  private async assertCanView(
    userId: string,
    request: ServiceRequestWithRelations,
  ) {
    if (request.requesterId === userId) return;
    if (request.providerId === userId) return;

    const isAdmin = await this.userRoles.hasRole(userId, Role.ADMIN);
    // Hide a request from everyone else instead of revealing that it exists.
    if (!isAdmin) {
      throw new NotFoundException('Service request not found');
    }
  }

  private async getProviderRequest(providerId: string, id: string) {
    const request = await this.getByIdOrThrow(id);

    if (request.providerId !== providerId) {
      throw new NotFoundException('Service request not found');
    }

    return request;
  }

  private async getByIdOrThrow(id: string) {
    const request = await this.prisma.serviceRequest.findUnique({
      where: { id },
      include: REQUEST_INCLUDE,
    });

    if (!request) {
      throw new NotFoundException('Service request not found');
    }

    return request;
  }

  private assertTransition(from: ServiceRequestStatus, to: ServiceRequestStatus) {
    if (!ALLOWED_TRANSITIONS[from]?.includes(to)) {
      throw new ConflictException(`Cannot change status from ${from} to ${to}`);
    }
  }
}
