import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { InvestmentState } from '../../generated/prisma/enums.js';

import {
  galleryOrder,
  gallerySelect,
  publicGallery,
} from '../farms/farm-image-gallery.js';

import type { QueryPortfolioDto } from './dto/query-portfolio.dto.js';

const previewLimit = 5;

const farmSelect = { id: true, name: true, deletedAt: true } as const;

const previewSelect = {
  id: true,
  status: true,
  units: true,
  amount: true,
  unitPriceSnapshot: true,
  reservedUntil: true,
  createdAt: true,
  opportunity: {
    select: {
      id: true,
      title: true,
      currency: true,
      status: true,
      startDate: true,
      endDate: true,
      farm: {
        select: {
          ...farmSelect,
          city: true,
          country: true,
          photos: { select: gallerySelect, orderBy: [...galleryOrder] },
        },
      },
    },
  },
} satisfies Prisma.InvestmentSelect;

type InvestmentPreview = Prisma.InvestmentGetPayload<{
  select: typeof previewSelect;
}>;
type FarmPreview = Prisma.FarmGetPayload<{ select: typeof farmSelect }>;

interface ActiveCurrencyTotal {
  currency: string;
  amount: Prisma.Decimal;
  count: bigint;
  units: bigint;
}

interface Activity {
  investmentId: string;
  opportunityTitle: string;
  type: 'RESERVED' | 'CONFIRMED' | 'CANCELLED' | 'EXPIRED' | 'REFUND_RECORDED';
  occurredAt: Date;
}

function projectFarm(farm: FarmPreview) {
  return {
    farmId: farm.id,
    farmName: farm.deletedAt === null ? farm.name : null,
  };
}

function projectInvestment({ opportunity, ...investment }: InvestmentPreview) {
  const { farm, ...publicOpportunity } = opportunity;
  return {
    ...investment,
    amount: investment.amount.toFixed(2),
    unitPriceSnapshot: investment.unitPriceSnapshot.toFixed(2),
    opportunity: {
      ...publicOpportunity,
      ...projectFarm(farm),
      city: farm.deletedAt ? null : farm.city,
      country: farm.deletedAt ? null : farm.country,
      coverImageUrl: farm.deletedAt
        ? null
        : publicGallery(farm.photos).coverImageUrl,
    },
  };
}

@Injectable()
export class InvestmentDashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async getPortfolio(investorId: string, query: QueryPortfolioDto) {
    const confirmed = { investorId, status: InvestmentState.CONFIRMED };
    const search = query.search?.trim().replace(/[\\%_]/g, '\\$&');
    const matching: Prisma.InvestmentWhereInput = {
      ...confirmed,
      ...(query.farmId ? { opportunity: { farmId: query.farmId } } : {}),
      ...(search
        ? {
            OR: [
              {
                opportunity: {
                  title: { contains: search, mode: 'insensitive' },
                },
              },
              {
                opportunity: {
                  farm: {
                    deletedAt: null,
                    name: { contains: search, mode: 'insensitive' },
                  },
                },
              },
            ],
          }
        : {}),
    };
    const dateDirection = query.sort === 'oldest' ? 'asc' : 'desc';
    const orderBy: Prisma.InvestmentOrderByWithRelationInput[] = [
      // Amount comparisons are meaningful only within the same currency.
      ...(query.sort === 'highest' || query.sort === 'lowest'
        ? [
            { opportunity: { currency: 'asc' as const } },
            {
              amount:
                query.sort === 'highest' ? ('desc' as const) : ('asc' as const),
            },
          ]
        : []),
      { paidAt: { sort: dateDirection, nulls: 'last' } },
      { id: 'asc' },
    ];

    return this.prisma.$transaction(
      async (tx) => {
        const amounts = await tx.$queryRaw<
          { currency: string; amount: Prisma.Decimal }[]
        >`
        SELECT opportunity.currency, SUM(investment.amount) AS amount
        FROM investments investment JOIN investment_opportunities opportunity ON opportunity.id = investment."opportunityId"
        WHERE investment."investorId" = ${investorId}::uuid AND investment.status = 'CONFIRMED'
        GROUP BY opportunity.currency ORDER BY opportunity.currency
      `;
        const confirmedCount = await tx.investment.count({ where: confirmed });
        const farms = await tx.farm.findMany({
          where: {
            investmentOpportunities: {
              some: { investments: { some: confirmed } },
            },
          },
          select: farmSelect,
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
        });
        const total = await tx.investment.count({ where: matching });
        const page = Math.min(
          query.page,
          Math.max(1, Math.ceil(total / query.limit)),
        );
        const items = await tx.investment.findMany({
          where: matching,
          orderBy,
          skip: (page - 1) * query.limit,
          take: query.limit,
          select: { ...previewSelect, paidAt: true },
        });
        return {
          summary: {
            amounts: amounts.map(({ currency, amount }) => ({
              currency,
              amount: amount.toFixed(2),
            })),
            confirmedCount,
            farmCount: farms.length,
          },
          farms: farms.map(projectFarm),
          items: items.map((item) => ({
            ...projectInvestment(item),
            paidAt: item.paidAt,
          })),
          total,
          page,
          limit: query.limit,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async getOverview(investorId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const [{ asOf }] = await tx.$queryRaw<[{ asOf: Date }]>`
        SELECT CURRENT_TIMESTAMP AT TIME ZONE 'UTC' AS "asOf"
      `;

        const active = {
          investorId,
          status: InvestmentState.PENDING_PAYMENT,
          reservedUntil: { gt: asOf },
        };
        const confirmed = { investorId, status: InvestmentState.CONFIRMED };
        const confirmedFarms = {
          investmentOpportunities: {
            some: { investments: { some: confirmed } },
          },
        };
        const newestFirst = [
          { createdAt: 'desc' },
          { id: 'desc' },
        ] satisfies Prisma.InvestmentOrderByWithRelationInput[];

        const activeAmounts = await tx.$queryRaw<ActiveCurrencyTotal[]>`
        SELECT opportunity.currency, SUM(investment.amount) AS amount,
          COUNT(*) AS count, SUM(investment.units) AS units
        FROM "investments" AS investment
        JOIN "investment_opportunities" AS opportunity ON opportunity.id = investment."opportunityId"
        WHERE investment."investorId" = ${investorId}::uuid
          AND investment.status = ${active.status}::"InvestmentState"
          AND investment."reservedUntil" > (${asOf.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        GROUP BY opportunity.currency
        ORDER BY opportunity.currency
      `;

        const activeItems = await tx.investment.findMany({
          where: active,
          orderBy: newestFirst,
          take: previewLimit,
          select: previewSelect,
        });

        const confirmedCount = await tx.investment.count({ where: confirmed });
        const confirmedItems = await tx.investment.findMany({
          where: confirmed,
          orderBy: [
            { paidAt: { sort: 'desc', nulls: 'last' } },
            ...newestFirst,
          ],
          take: previewLimit,
          select: previewSelect,
        });

        // reservedUntil is an expiry event only after the stored state is EXPIRED.
        const recentActivity = await tx.$queryRaw<Activity[]>`
        SELECT investment.id AS "investmentId", opportunity.title AS "opportunityTitle",
          event.type, event."occurredAt"
        FROM "investments" AS investment
        JOIN "investment_opportunities" AS opportunity ON opportunity.id = investment."opportunityId"
        CROSS JOIN LATERAL (VALUES
          ('RESERVED', investment."createdAt"),
          ('CONFIRMED', investment."paidAt"),
          ('CANCELLED', investment."cancelledAt"),
          ('EXPIRED', CASE WHEN investment.status = 'EXPIRED' THEN investment."reservedUntil" END),
          ('REFUND_RECORDED', investment."refundedAt")
        ) AS event(type, "occurredAt")
        WHERE investment."investorId" = ${investorId}::uuid
          AND event."occurredAt" IS NOT NULL
        ORDER BY event."occurredAt" DESC, investment.id DESC, event.type ASC
        LIMIT ${previewLimit}
      `;

        const farmCount = await tx.farm.count({ where: confirmedFarms });
        const farms = await tx.farm.findMany({
          where: confirmedFarms,
          orderBy: { id: 'asc' },
          take: previewLimit,
          select: farmSelect,
        });

        // Group once by currency, confirmation day and farm; payment attempts never enter this calculation.
        const capital = await tx.$queryRaw<
          {
            currency: string;
            day: Date | null;
            farmId: string;
            farmName: string | null;
            amount: Prisma.Decimal;
            units: bigint;
          }[]
        >`
          SELECT o.currency, date_trunc('day', i."paidAt") AS day,
            f.id AS "farmId", CASE WHEN f."deletedAt" IS NULL THEN f.name END AS "farmName",
            SUM(i.amount) AS amount, SUM(i.units) AS units
          FROM investments i JOIN investment_opportunities o ON o.id = i."opportunityId"
          JOIN farms f ON f.id = o."farmId"
          WHERE i."investorId" = ${investorId}::uuid AND i.status = 'CONFIRMED'
          GROUP BY o.currency, day, f.id, f.name, f."deletedAt"
          ORDER BY day ASC NULLS LAST, f.id
        `;
        const recentPayments = await tx.payment.findMany({
          where: { investment: { investorId } },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: previewLimit,
          select: {
            id: true,
            status: true,
            currency: true,
            amountMinor: true,
            createdAt: true,
            verifiedAt: true,
            provider: true,
            investment: {
              select: { opportunity: { select: { title: true } } },
            },
          },
        });
        return {
          asOf,
          portfolio: {
            capital: capital.map(({ amount, units, ...row }) => ({
              ...row,
              amount: amount.toFixed(2),
              units: Number(units),
            })),
            recentPayments: recentPayments.map(
              ({ amountMinor, investment, ...row }) => ({
                ...row,
                amountMinor: amountMinor.toString(),
                title: investment.opportunity.title,
              }),
            ),
          },
          activeReservations: {
            count: Number(
              activeAmounts.reduce((sum, row) => sum + row.count, 0n),
            ),
            units: Number(
              activeAmounts.reduce((sum, row) => sum + row.units, 0n),
            ),
            amounts: activeAmounts.map(({ currency, amount }) => ({
              currency,
              amount: amount.toFixed(2),
            })),
            items: activeItems.map(projectInvestment),
          },
          confirmedInvestments: {
            count: confirmedCount,
            items: confirmedItems.map(projectInvestment),
          },
          recentActivity,
          farmsInvestedIn: {
            count: farmCount,
            items: farms.map(projectFarm),
          },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}

export type InvestmentDashboardOverview = Awaited<
  ReturnType<InvestmentDashboardService['getOverview']>
>;
