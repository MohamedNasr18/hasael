import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { InvestmentStatus } from '../../generated/prisma/enums.js';
import type {
  QueryOwnerFarmsDto,
  QueryOwnerOpportunitiesDto,
} from './dto/query-farm-owner.dto.js';

const previews = { farms: 5, opportunities: 5, events: 5 };
const farmSelect = {
  id: true,
  name: true,
  description: true,
  farmType: true,
  country: true,
  city: true,
  address: true,
  sizeInHectares: true,
  images: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { investmentOpportunities: true } },
} as const;
const opportunitySelect = {
  id: true,
  title: true,
  status: true,
  currency: true,
  unitPrice: true,
  totalUnits: true,
  committedUnits: true,
  investmentDeadline: true,
  expectedHarvestDate: true,
  endDate: true,
  createdAt: true,
  rejectionReason: true,
  farmId: true,
  farm: { select: { name: true } },
} as const;

function farmItem({
  _count,
  sizeInHectares,
  ...farm
}: Prisma.FarmGetPayload<{ select: typeof farmSelect }>) {
  return {
    ...farm,
    sizeInHectares: sizeInHectares === null ? null : Number(sizeInHectares),
    opportunityCount: _count.investmentOpportunities,
  };
}

// Decimal(15,2) times a PostgreSQL integer may exceed Decimal's default 20 significant digits.
const Money = Prisma.Decimal.clone({
  precision: 36,
  rounding: Prisma.Decimal.ROUND_HALF_UP,
});
export function commitmentMetrics(
  price: Prisma.Decimal,
  total: number,
  committed: number,
) {
  const unit = new Money(price.toString());
  const target = unit.mul(total);
  const availableUnits = Math.max(0, total - committed);
  return {
    unitPrice: unit.toFixed(2),
    fundingTarget: target.toFixed(2),
    availableUnits,
    committedAmount: unit.mul(committed).toFixed(2),
    remainingCommitmentAmount: unit.mul(availableUnits).toFixed(2),
    commitmentProgressPercentage:
      target.isPositive() && !target.isZero() && total > 0
        ? new Money(Math.min(total, committed)).mul(100).div(total).toFixed(2)
        : '0.00',
  };
}

function opportunityItem(
  {
    farm,
    unitPrice,
    rejectionReason,
    ...row
  }: Prisma.InvestmentOpportunityGetPayload<{
    select: typeof opportunitySelect;
  }>,
  now: Date,
) {
  return {
    ...row,
    farmName: farm.name,
    rejectionReason: row.status === 'DRAFT' ? rejectionReason : null,
    ...commitmentMetrics(unitPrice, row.totalUnits, row.committedUnits),
    isInvestmentDeadlinePassed:
      row.investmentDeadline !== null && row.investmentDeadline <= now,
  };
}

const eventFields = [
  ['investmentDeadline', 'INVESTMENT_DEADLINE'],
  ['expectedHarvestDate', 'EXPECTED_HARVEST'],
  ['endDate', 'PLANNED_END'],
] as const;
function owned(ownerId: string) {
  return { ownerId, deletedAt: null };
}
function pagination({
  page,
  limit,
  sortBy,
  sortOrder,
}: {
  page: number;
  limit: number;
  sortBy: string;
  sortOrder: 'asc' | 'desc';
}) {
  return {
    skip: (page - 1) * limit,
    take: limit,
    orderBy: [{ [sortBy]: sortOrder }, { id: sortOrder }],
  };
}

@Injectable()
export class FarmOwnerDashboardService {
  constructor(private readonly db: PrismaService) {}

  async farms(ownerId: string, q: QueryOwnerFarmsDto) {
    const { page, limit, search, farmType } = q;
    const where: Prisma.FarmWhereInput = { ...owned(ownerId), farmType };
    if (search)
      where.OR = ['name', 'city', 'country'].map((field) => ({
        [field]: { contains: search, mode: 'insensitive' },
      }));
    const [rows, total] = await this.db.$transaction(
      [
        this.db.farm.findMany({ where, select: farmSelect, ...pagination(q) }),
        this.db.farm.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return { items: rows.map(farmItem), total, page, limit };
  }

  async opportunities(ownerId: string, q: QueryOwnerOpportunitiesDto) {
    const { farmId, status, search, page, limit } = q;
    const farm = owned(ownerId);
    const now = new Date();
    const where: Prisma.InvestmentOpportunityWhereInput = {
      farm,
      farmId,
      status,
    };
    if (search) where.title = { contains: search, mode: 'insensitive' };
    return this.db.$transaction(
      async (tx) => {
        if (
          farmId &&
          !(await tx.farm.findFirst({
            where: { ...farm, id: farmId },
            select: { id: true },
          }))
        )
          throw new NotFoundException('Farm not found');
        const rows = await tx.investmentOpportunity.findMany({
          where,
          select: opportunitySelect,
          ...pagination(q),
        });
        const total = await tx.investmentOpportunity.count({ where });
        return {
          items: rows.map((row) => opportunityItem(row, now)),
          total,
          page,
          limit,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  async dashboard(ownerId: string) {
    const farm = owned(ownerId);
    const now = new Date();
    const orderBy = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
    return this.db.$transaction(
      async (tx) => {
        const areas = await tx.farm.aggregate({
          where: farm,
          _count: { _all: true, sizeInHectares: true },
          _sum: { sizeInHectares: true },
        });
        const groups = await tx.investmentOpportunity.groupBy({
          by: ['status'],
          where: { farm },
          _count: { _all: true },
        });
        const counts = new Map(groups.map((g) => [g.status, g._count._all]));
        const opportunityStats = {
          draft: counts.get('DRAFT') ?? 0,
          pendingReview: counts.get('PENDING_REVIEW') ?? 0,
          open: counts.get('OPEN') ?? 0,
          fullySubscribed: counts.get('FULLY_SUBSCRIBED') ?? 0,
          closed: counts.get('CLOSED') ?? 0,
          cancelled: counts.get('CANCELLED') ?? 0,
        };
        const totalFarms = areas._count._all;
        const totalOpportunities = Object.values(opportunityStats).reduce(
          (sum, n) => sum + n,
          0,
        );
        const farms = await tx.farm.findMany({
          where: farm,
          select: farmSelect,
          orderBy,
          take: previews.farms,
        });
        const recent = await tx.investmentOpportunity.findMany({
          where: { farm },
          select: opportunitySelect,
          orderBy,
          take: previews.opportunities,
        });
        const upcomingEvents = await this.events(tx, farm, now);
        return {
          summary: {
            totalFarms,
            farmsWithoutArea: totalFarms - areas._count.sizeInHectares,
            totalLandAreaHectares:
              areas._sum.sizeInHectares?.toFixed(2) ??
              (totalFarms ? null : '0.00'),
            totalOpportunities,
            openOpportunities: opportunityStats.open,
          },
          opportunityStats,
          farms: {
            items: farms.map(farmItem),
            total: totalFarms,
            page: 1,
            limit: previews.farms,
          },
          recentOpportunities: {
            items: recent.map((row) => opportunityItem(row, now)),
            total: totalOpportunities,
            page: 1,
            limit: previews.opportunities,
          },
          upcomingEvents,
          generatedAt: now,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  private async events(
    tx: Prisma.TransactionClient,
    farm: ReturnType<typeof owned>,
    now: Date,
  ) {
    const events = [];
    for (const [field, type] of eventFields) {
      const status =
        field === 'investmentDeadline'
          ? InvestmentStatus.OPEN
          : { in: [InvestmentStatus.OPEN, InvestmentStatus.FULLY_SUBSCRIBED] };
      const rows = await tx.investmentOpportunity.findMany({
        where: { farm, status, [field]: { gt: now } },
        orderBy: [{ [field]: 'asc' }, { id: 'asc' }],
        take: previews.events,
        select: {
          id: true,
          title: true,
          farmId: true,
          farm: { select: { name: true } },
          investmentDeadline: true,
          expectedHarvestDate: true,
          endDate: true,
        },
      });
      for (const row of rows) {
        const date = row[field];
        if (date && date > now)
          events.push({
            type,
            date,
            opportunityId: row.id,
            opportunityTitle: row.title,
            farmId: row.farmId,
            farmName: row.farm.name,
          });
      }
    }
    return events
      .sort((a, b) => a.date.getTime() - b.date.getTime())
      .slice(0, previews.events);
  }
}
