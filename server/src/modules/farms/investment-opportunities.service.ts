import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import {
  InvestmentStatus,
  PayoutFrequency,
  ReturnBasis,
  ReturnType,
  Role,
  YieldUnit,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../database/prisma.service.js';
import { UserRolesService } from '../users/services/user-roles.service.js';
import { CreateInvestmentOpportunityDto } from './dto/create-investment-opportunity.dto.js';
import { QueryInvestmentOpportunitiesDto } from './dto/query-investment-opportunities.dto.js';
import { RejectInvestmentOpportunityDto } from './dto/reject-investment-opportunity.dto.js';
import { UpdateInvestmentOpportunityDto } from './dto/update-investment-opportunity.dto.js';

/** Statuses any authenticated user may read. */
const PUBLIC_STATUSES: InvestmentStatus[] = [
  InvestmentStatus.OPEN,
  InvestmentStatus.FULLY_SUBSCRIBED,
  InvestmentStatus.CLOSED,
];

/**
 * The single source of truth for lifecycle changes. Every transition method
 * calls `assertTransition`, so an invalid move always fails the same way.
 */
const ALLOWED_TRANSITIONS: Record<InvestmentStatus, InvestmentStatus[]> = {
  [InvestmentStatus.DRAFT]: [
    InvestmentStatus.PENDING_REVIEW,
    InvestmentStatus.CANCELLED,
  ],
  [InvestmentStatus.PENDING_REVIEW]: [
    InvestmentStatus.OPEN,
    InvestmentStatus.DRAFT,
    InvestmentStatus.CANCELLED,
  ],
  [InvestmentStatus.OPEN]: [
    InvestmentStatus.CLOSED,
    InvestmentStatus.CANCELLED,
  ],
  [InvestmentStatus.FULLY_SUBSCRIBED]: [
    InvestmentStatus.CLOSED,
    InvestmentStatus.CANCELLED,
  ],
  [InvestmentStatus.CLOSED]: [],
  [InvestmentStatus.CANCELLED]: [],
};

/** Fields that stay editable while the round is OPEN. */
const OPEN_EDITABLE_FIELDS = ['description', 'termsAndConditions'] as const;

const OPPORTUNITY_INCLUDE = {
  farm: {
    select: {
      id: true,
      ownerId: true,
      name: true,
      deletedAt: true,
    },
  },
} as const;

interface OpportunityWithFarm {
  id: string;
  farmId: string;
  title: string;
  description: string | null;
  status: InvestmentStatus;
  currency: string;
  landValue: Prisma.Decimal;
  valuationDate: Date | null;
  totalUnits: number;
  unitPrice: Prisma.Decimal;
  minUnitsPerInvestor: number;
  maxUnitsPerInvestor: number | null;
  committedUnits: number;
  minFundingTarget: Prisma.Decimal | null;
  returnType: ReturnType;
  returnBasis: ReturnBasis | null;
  profitSharePercentage: Prisma.Decimal | null;
  payoutFrequency: PayoutFrequency | null;
  cropName: string | null;
  expectedYieldPerUnit: Prisma.Decimal | null;
  yieldUnit: YieldUnit | null;
  harvestSeason: string | null;
  returnNotes: string | null;
  investmentDeadline: Date | null;
  startDate: Date | null;
  endDate: Date | null;
  expectedHarvestDate: Date | null;
  termsAndConditions: string | null;
  reviewedById: string | null;
  reviewedAt: Date | null;
  rejectionReason: string | null;
  publishedAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  farm: {
    id: string;
    ownerId: string;
    name: string;
    deletedAt: Date | null;
  };
}

/** API money/percentage values are always decimal strings. */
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

function toOpportunityResponse(opportunity: OpportunityWithFarm) {
  const unitPrice = new Prisma.Decimal(opportunity.unitPrice);

  return {
    id: opportunity.id,
    farmId: opportunity.farmId,
    title: opportunity.title,
    description: opportunity.description,
    status: opportunity.status,
    currency: opportunity.currency,
    landValue: decimalString(opportunity.landValue),
    valuationDate: opportunity.valuationDate,
    totalUnits: opportunity.totalUnits,
    unitPrice: decimalString(opportunity.unitPrice),
    minUnitsPerInvestor: opportunity.minUnitsPerInvestor,
    maxUnitsPerInvestor: opportunity.maxUnitsPerInvestor,
    committedUnits: opportunity.committedUnits,
    minFundingTarget: decimalString(opportunity.minFundingTarget),
    returnType: opportunity.returnType,
    returnBasis: opportunity.returnBasis,
    profitSharePercentage: decimalString(opportunity.profitSharePercentage),
    payoutFrequency: opportunity.payoutFrequency,
    cropName: opportunity.cropName,
    expectedYieldPerUnit: decimalString(opportunity.expectedYieldPerUnit),
    yieldUnit: opportunity.yieldUnit,
    harvestSeason: opportunity.harvestSeason,
    returnNotes: opportunity.returnNotes,
    investmentDeadline: opportunity.investmentDeadline,
    startDate: opportunity.startDate,
    endDate: opportunity.endDate,
    expectedHarvestDate: opportunity.expectedHarvestDate,
    termsAndConditions: opportunity.termsAndConditions,
    reviewedAt: opportunity.reviewedAt,
    rejectionReason: opportunity.rejectionReason,
    publishedAt: opportunity.publishedAt,
    closedAt: opportunity.closedAt,
    // Derived, never stored.
    fundingTarget: unitPrice.mul(opportunity.totalUnits).toFixed(2),
    minInvestmentAmount: unitPrice
      .mul(opportunity.minUnitsPerInvestor)
      .toFixed(2),
    availableUnits: opportunity.totalUnits - opportunity.committedUnits,
    createdAt: opportunity.createdAt,
    updatedAt: opportunity.updatedAt,
  };
}

/**
 * Investment rounds on a farm.
 *
 * Route guards handle role access (FARM_OWNER / ADMIN); this service adds farm
 * ownership, status transitions, visibility and submit-time validation.
 */
@Injectable()
export class InvestmentOpportunitiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly userRoles: UserRolesService,
  ) {}

  async create(
    userId: string,
    farmId: string,
    dto: CreateInvestmentOpportunityDto,
  ) {
    await this.getOwnedFarm(userId, farmId);

    const minUnitsPerInvestor = dto.minUnitsPerInvestor ?? 1;
    this.assertUnitRange(dto.totalUnits, minUnitsPerInvestor);

    const opportunity = await this.prisma.investmentOpportunity.create({
      data: {
        farmId,
        title: dto.title,
        description: dto.description,
        status: InvestmentStatus.DRAFT,
        currency: dto.currency ?? 'EGP',
        landValue: dto.landValue,
        valuationDate: dto.valuationDate,
        totalUnits: dto.totalUnits,
        unitPrice: dto.unitPrice,
        minUnitsPerInvestor,
        maxUnitsPerInvestor: dto.maxUnitsPerInvestor,
        minFundingTarget: dto.minFundingTarget,
        returnType: dto.returnType,
        returnBasis: dto.returnBasis,
        profitSharePercentage: dto.profitSharePercentage,
        payoutFrequency: dto.payoutFrequency,
        cropName: dto.cropName,
        expectedYieldPerUnit: dto.expectedYieldPerUnit,
        yieldUnit: dto.yieldUnit,
        harvestSeason: dto.harvestSeason,
        returnNotes: dto.returnNotes,
        investmentDeadline: dto.investmentDeadline,
        startDate: dto.startDate,
        endDate: dto.endDate,
        expectedHarvestDate: dto.expectedHarvestDate,
        termsAndConditions: dto.termsAndConditions,
      },
      include: OPPORTUNITY_INCLUDE,
    });

    return toOpportunityResponse(opportunity);
  }

  async findAllForFarm(
    userId: string,
    farmId: string,
    query: QueryInvestmentOpportunitiesDto,
  ) {
    const farm = await this.prisma.farm.findFirst({
      where: { id: farmId, deletedAt: null },
      select: { ownerId: true },
    });

    if (!farm) {
      throw new NotFoundException('Farm not found');
    }

    const isOwner = farm.ownerId === userId;
    const isAdmin =
      !isOwner && (await this.userRoles.hasRole(userId, Role.ADMIN));

    const where: Prisma.InvestmentOpportunityWhereInput = { farmId };
    if (!isOwner && !isAdmin) {
      where.status = { in: PUBLIC_STATUSES };
    }

    return this.findPage(where, query);
  }

  async findPending(query: QueryInvestmentOpportunitiesDto) {
    return this.findPage({ status: InvestmentStatus.PENDING_REVIEW }, query);
  }

  async findOne(userId: string, id: string) {
    const opportunity = await this.prisma.investmentOpportunity.findFirst({
      where: { id, farm: { deletedAt: null } },
      include: OPPORTUNITY_INCLUDE,
    });

    if (!opportunity) {
      throw new NotFoundException('Investment opportunity not found');
    }

    await this.assertCanView(userId, opportunity);

    return toOpportunityResponse(opportunity);
  }

  async update(
    userId: string,
    id: string,
    dto: UpdateInvestmentOpportunityDto,
  ) {
    const opportunity = await this.getManagedOpportunity(userId, id);
    const fields = Object.keys(dto) as (keyof UpdateInvestmentOpportunityDto)[];

    if (fields.length === 0) {
      throw new BadRequestException('No valid fields provided to update');
    }

    let data: Prisma.InvestmentOpportunityUncheckedUpdateInput;

    if (opportunity.status === InvestmentStatus.DRAFT) {
      data = this.buildUpdateData(dto);
      this.assertUnitRange(
        dto.totalUnits ?? opportunity.totalUnits,
        dto.minUnitsPerInvestor ?? opportunity.minUnitsPerInvestor,
      );
    } else if (opportunity.status === InvestmentStatus.OPEN) {
      const hasFrozenField = fields.some(
        (field) =>
          !OPEN_EDITABLE_FIELDS.includes(
            field as (typeof OPEN_EDITABLE_FIELDS)[number],
          ),
      );

      if (hasFrozenField) {
        throw new BadRequestException(
          'Only description and termsAndConditions can be updated while the opportunity is OPEN',
        );
      }

      data = {};
      if (dto.description !== undefined) data.description = dto.description;
      if (dto.termsAndConditions !== undefined) {
        data.termsAndConditions = dto.termsAndConditions;
      }
    } else {
      throw new ConflictException(
        `Opportunities in status ${opportunity.status} cannot be edited`,
      );
    }

    const updated = await this.prisma.investmentOpportunity.update({
      where: { id },
      data,
      include: OPPORTUNITY_INCLUDE,
    });

    return toOpportunityResponse(updated);
  }

  async remove(userId: string, id: string) {
    const opportunity = await this.getManagedOpportunity(userId, id);

    if (opportunity.status !== InvestmentStatus.DRAFT) {
      throw new ConflictException(
        'Only DRAFT opportunities can be deleted; cancel it instead',
      );
    }

    if (opportunity.committedUnits > 0) {
      throw new ConflictException(
        'This opportunity has commitments and cannot be deleted; cancel it instead',
      );
    }

    await this.prisma.investmentOpportunity.delete({ where: { id } });

    return { id, message: 'Investment opportunity deleted successfully' };
  }

  async submit(userId: string, id: string) {
    const opportunity = await this.getManagedOpportunity(userId, id);

    this.assertTransition(opportunity.status, InvestmentStatus.PENDING_REVIEW);
    this.assertReadyForReview(opportunity);

    const updated = await this.prisma.investmentOpportunity.update({
      where: { id },
      data: { status: InvestmentStatus.PENDING_REVIEW },
      include: OPPORTUNITY_INCLUDE,
    });

    return toOpportunityResponse(updated);
  }

  async approve(adminId: string, id: string) {
    const opportunity = await this.getOpportunityOrThrow(id);

    this.assertTransition(opportunity.status, InvestmentStatus.OPEN);
    this.assertReadyForReview(opportunity);

    const existingOpen = await this.prisma.investmentOpportunity.findFirst({
      where: {
        farmId: opportunity.farmId,
        status: InvestmentStatus.OPEN,
        id: { not: id },
      },
      select: { id: true },
    });

    if (existingOpen) {
      throw new ConflictException(
        'This farm already has an open investment opportunity',
      );
    }

    try {
      const updated = await this.prisma.investmentOpportunity.update({
        where: { id },
        data: {
          status: InvestmentStatus.OPEN,
          reviewedById: adminId,
          reviewedAt: new Date(),
          rejectionReason: null,
          publishedAt: new Date(),
        },
        include: OPPORTUNITY_INCLUDE,
      });

      return toOpportunityResponse(updated);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          'This farm already has an open investment opportunity',
        );
      }
      throw error;
    }
  }

  async reject(
    adminId: string,
    id: string,
    dto: RejectInvestmentOpportunityDto,
  ) {
    const opportunity = await this.getOpportunityOrThrow(id);

    this.assertTransition(opportunity.status, InvestmentStatus.DRAFT);

    const updated = await this.prisma.investmentOpportunity.update({
      where: { id },
      data: {
        status: InvestmentStatus.DRAFT,
        reviewedById: adminId,
        reviewedAt: new Date(),
        rejectionReason: dto.rejectionReason,
        publishedAt: null,
      },
      include: OPPORTUNITY_INCLUDE,
    });

    return toOpportunityResponse(updated);
  }

  async close(userId: string, id: string) {
    const opportunity = await this.getManagedOpportunity(userId, id, true);

    this.assertTransition(opportunity.status, InvestmentStatus.CLOSED);

    const updated = await this.prisma.investmentOpportunity.update({
      where: { id },
      data: {
        status: InvestmentStatus.CLOSED,
        closedAt: new Date(),
      },
      include: OPPORTUNITY_INCLUDE,
    });

    return toOpportunityResponse(updated);
  }

  async cancel(userId: string, id: string) {
    const opportunity = await this.getManagedOpportunity(userId, id, true);

    this.assertTransition(opportunity.status, InvestmentStatus.CANCELLED);

    const updated = await this.prisma.investmentOpportunity.update({
      where: { id },
      data: {
        status: InvestmentStatus.CANCELLED,
        closedAt: new Date(),
      },
      include: OPPORTUNITY_INCLUDE,
    });

    return toOpportunityResponse(updated);
  }

  private async findPage(
    where: Prisma.InvestmentOpportunityWhereInput,
    query: QueryInvestmentOpportunitiesDto,
  ) {
    const { page, limit } = query;

    const [opportunities, total] = await Promise.all([
      this.prisma.investmentOpportunity.findMany({
        where,
        include: OPPORTUNITY_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.investmentOpportunity.count({ where }),
    ]);

    return {
      items: opportunities.map(toOpportunityResponse),
      total,
      page,
      limit,
    };
  }

  private async assertCanView(
    userId: string,
    opportunity: OpportunityWithFarm,
  ) {
    if (PUBLIC_STATUSES.includes(opportunity.status)) return;
    if (opportunity.farm.ownerId === userId) return;

    const isAdmin = await this.userRoles.hasRole(userId, Role.ADMIN);
    // Hide non-public rounds instead of revealing that they exist.
    if (!isAdmin) {
      throw new NotFoundException('Investment opportunity not found');
    }
  }

  private async getOwnedFarm(userId: string, farmId: string) {
    const farm = await this.prisma.farm.findFirst({
      where: { id: farmId, deletedAt: null },
      select: { id: true, ownerId: true },
    });

    if (!farm) {
      throw new NotFoundException('Farm not found');
    }

    if (farm.ownerId !== userId) {
      throw new ForbiddenException(
        'You can only create opportunities on your own farms',
      );
    }

    return farm;
  }

  private async getManagedOpportunity(
    userId: string,
    id: string,
    allowAdmin = false,
  ) {
    const opportunity = await this.getOpportunityOrThrow(id);

    if (opportunity.farm.ownerId !== userId) {
      if (!allowAdmin) {
        throw new ForbiddenException(
          'You can only manage opportunities on your own farms',
        );
      }

      const isAdmin = await this.userRoles.hasRole(userId, Role.ADMIN);
      if (!isAdmin) {
        throw new ForbiddenException(
          'You can only manage opportunities on your own farms',
        );
      }
    }

    return opportunity;
  }

  private async getOpportunityOrThrow(id: string) {
    const opportunity = await this.prisma.investmentOpportunity.findFirst({
      where: { id, farm: { deletedAt: null } },
      include: OPPORTUNITY_INCLUDE,
    });

    if (!opportunity) {
      throw new NotFoundException('Investment opportunity not found');
    }

    return opportunity;
  }

  private assertTransition(from: InvestmentStatus, to: InvestmentStatus) {
    if (!ALLOWED_TRANSITIONS[from]?.includes(to)) {
      throw new ConflictException(`Cannot change status from ${from} to ${to}`);
    }
  }

  /**
   * Mirrors the database CHECK constraint so an impossible unit split is a
   * 400 instead of a raw constraint error.
   */
  private assertUnitRange(totalUnits: number, minUnitsPerInvestor: number) {
    if (minUnitsPerInvestor > totalUnits) {
      throw new BadRequestException(
        'minUnitsPerInvestor cannot exceed totalUnits',
      );
    }
  }

  /**
   * Full validation, run only when a draft is submitted for review (and again
   * on approval as a safety net).
   */
  private assertReadyForReview(opportunity: OpportunityWithFarm) {
    const missing: string[] = [];

    const needsCashReturn =
      opportunity.returnType === ReturnType.CASH ||
      opportunity.returnType === ReturnType.MIXED;
    const needsCropReturn =
      opportunity.returnType === ReturnType.CROPS ||
      opportunity.returnType === ReturnType.MIXED;

    if (needsCashReturn) {
      if (!opportunity.returnBasis) missing.push('returnBasis');
      if (!opportunity.payoutFrequency) missing.push('payoutFrequency');
      if (opportunity.profitSharePercentage === null) {
        missing.push('profitSharePercentage');
      }
    }

    if (needsCropReturn) {
      if (!opportunity.cropName) missing.push('cropName');
      if (opportunity.expectedYieldPerUnit === null) {
        missing.push('expectedYieldPerUnit');
      }
      if (!opportunity.yieldUnit) missing.push('yieldUnit');
    }

    if (missing.length > 0) {
      throw new BadRequestException(
        `Missing required fields: ${missing.join(', ')}`,
      );
    }

    if (
      opportunity.investmentDeadline &&
      opportunity.startDate &&
      opportunity.investmentDeadline > opportunity.startDate
    ) {
      throw new BadRequestException(
        'investmentDeadline must be on or before startDate',
      );
    }

    if (
      opportunity.startDate &&
      opportunity.endDate &&
      opportunity.startDate >= opportunity.endDate
    ) {
      throw new BadRequestException('startDate must be before endDate');
    }

    if (opportunity.maxUnitsPerInvestor !== null) {
      if (opportunity.maxUnitsPerInvestor < opportunity.minUnitsPerInvestor) {
        throw new BadRequestException(
          'maxUnitsPerInvestor must be at least minUnitsPerInvestor',
        );
      }

      if (opportunity.maxUnitsPerInvestor > opportunity.totalUnits) {
        throw new BadRequestException(
          'maxUnitsPerInvestor cannot exceed totalUnits',
        );
      }
    }
  }

  private buildUpdateData(
    dto: UpdateInvestmentOpportunityDto,
  ): Prisma.InvestmentOpportunityUncheckedUpdateInput {
    const data: Prisma.InvestmentOpportunityUncheckedUpdateInput = {};

    if (dto.title !== undefined) data.title = dto.title;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.currency !== undefined) data.currency = dto.currency;
    if (dto.landValue !== undefined) data.landValue = dto.landValue;
    if (dto.valuationDate !== undefined) {
      data.valuationDate = dto.valuationDate;
    }
    if (dto.totalUnits !== undefined) data.totalUnits = dto.totalUnits;
    if (dto.unitPrice !== undefined) data.unitPrice = dto.unitPrice;
    if (dto.minUnitsPerInvestor !== undefined) {
      data.minUnitsPerInvestor = dto.minUnitsPerInvestor;
    }
    if (dto.maxUnitsPerInvestor !== undefined) {
      data.maxUnitsPerInvestor = dto.maxUnitsPerInvestor;
    }
    if (dto.minFundingTarget !== undefined) {
      data.minFundingTarget = dto.minFundingTarget;
    }
    if (dto.returnType !== undefined) data.returnType = dto.returnType;
    if (dto.returnBasis !== undefined) data.returnBasis = dto.returnBasis;
    if (dto.profitSharePercentage !== undefined) {
      data.profitSharePercentage = dto.profitSharePercentage;
    }
    if (dto.payoutFrequency !== undefined) {
      data.payoutFrequency = dto.payoutFrequency;
    }
    if (dto.cropName !== undefined) data.cropName = dto.cropName;
    if (dto.expectedYieldPerUnit !== undefined) {
      data.expectedYieldPerUnit = dto.expectedYieldPerUnit;
    }
    if (dto.yieldUnit !== undefined) data.yieldUnit = dto.yieldUnit;
    if (dto.harvestSeason !== undefined) {
      data.harvestSeason = dto.harvestSeason;
    }
    if (dto.returnNotes !== undefined) data.returnNotes = dto.returnNotes;
    if (dto.investmentDeadline !== undefined) {
      data.investmentDeadline = dto.investmentDeadline;
    }
    if (dto.startDate !== undefined) data.startDate = dto.startDate;
    if (dto.endDate !== undefined) data.endDate = dto.endDate;
    if (dto.expectedHarvestDate !== undefined) {
      data.expectedHarvestDate = dto.expectedHarvestDate;
    }
    if (dto.termsAndConditions !== undefined) {
      data.termsAndConditions = dto.termsAndConditions;
    }

    return data;
  }
}
