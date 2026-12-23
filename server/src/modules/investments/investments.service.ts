import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '../../generated/prisma/client.js';
import {
  InvestmentState,
  InvestmentStatus,
} from '../../generated/prisma/enums.js';
import { unresolvedPaymentWhere } from '../payments/payment-state.js';
import { PrismaService } from '../../database/prisma.service.js';
import { parseDurationMs } from '../../common/utils/duration.js';
import { decimalString } from '../../common/utils/decimal.js';
import { QueryInvestmentsDto } from './dto/query-investments.dto.js';
import { ReserveInvestmentDto } from './dto/reserve-investment.dto.js';

const DEFAULT_RESERVATION_WINDOW = '15m';
const DEFAULT_RESERVATION_WINDOW_MS = 15 * 60_000;

const SETTLEABLE_STATUSES: InvestmentStatus[] = [
  InvestmentStatus.OPEN,
  InvestmentStatus.FULLY_SUBSCRIBED,
];

const INVESTMENT_INCLUDE = {
  investor: { select: { id: true, fullName: true } },
  opportunity: {
    select: {
      id: true,
      title: true,
      farmId: true,
      status: true,
      currency: true,
    },
  },
} as const;

interface InvestmentWithRelations {
  id: string;
  opportunityId: string;
  investorId: string;
  units: number;
  unitPriceSnapshot: Prisma.Decimal;
  amount: Prisma.Decimal;
  status: InvestmentState;
  reservedUntil: Date | null;
  paidAt: Date | null;
  cancelledAt: Date | null;
  refundedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  investor: { id: string; fullName: string };
  opportunity: {
    id: string;
    title: string;
    farmId: string;
    status: InvestmentStatus;
    currency: string;
  };
}

function toInvestmentResponse(investment: InvestmentWithRelations) {
  return {
    id: investment.id,
    opportunityId: investment.opportunityId,
    investorId: investment.investorId,
    units: investment.units,
    unitPriceSnapshot: decimalString(investment.unitPriceSnapshot),
    amount: decimalString(investment.amount),
    status: investment.status,
    reservedUntil: investment.reservedUntil,
    paidAt: investment.paidAt,
    cancelledAt: investment.cancelledAt,
    refundedAt: investment.refundedAt,
    investor: investment.investor,
    opportunity: investment.opportunity,
    createdAt: investment.createdAt,
    updatedAt: investment.updatedAt,
  };
}

@Injectable()
export class InvestmentsService {
  private readonly reservationWindowMs: number;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.reservationWindowMs = parseDurationMs(
      config.get<string>('INVESTMENT_RESERVATION_WINDOW') ??
        DEFAULT_RESERVATION_WINDOW,
      DEFAULT_RESERVATION_WINDOW_MS,
    );
  }

  async reserve(
    investorId: string,
    dto: ReserveInvestmentDto,
    idempotencyKey?: string,
  ) {
    const opportunityId = dto.opportunityId.toLowerCase();
    const { units } = dto;
    if (
      idempotencyKey !== undefined &&
      !/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey)
    ) {
      throw new BadRequestException('Invalid Idempotency-Key');
    }

    const result = await this.prisma.$transaction(
      async (tx) => {
        if (idempotencyKey !== undefined) {
          // Take the key lock before the opportunity lock. A key spans opportunities.
          const lockKey = JSON.stringify([
            'investment-reservation',
            investorId.toLowerCase(),
            idempotencyKey,
          ]);
          await tx.$queryRaw`
          SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))
        `;
          const original = await tx.investment.findUnique({
            where: {
              investorId_idempotencyKey: { investorId, idempotencyKey },
            },
            include: INVESTMENT_INCLUDE,
          });
          if (original) {
            if (
              original.opportunityId !== opportunityId ||
              original.units !== units
            ) {
              throw new ConflictException(
                'Idempotency-Key already used for a different reservation',
              );
            }
            return toInvestmentResponse(original);
          }
        }

        await this.lockOpportunity(tx, opportunityId);
        const now = await this.databaseNow(tx);
        await this.expireOpportunityReservations(tx, opportunityId, now);

        const opportunity = await tx.investmentOpportunity.findFirst({
          where: { id: opportunityId, farm: { deletedAt: null } },
          select: {
            status: true,
            investmentDeadline: true,
            minUnitsPerInvestor: true,
            maxUnitsPerInvestor: true,
            unitPrice: true,
            farm: { select: { ownerId: true } },
          },
        });

        // Return business errors so any reconciled expirations still commit.
        if (!opportunity) {
          return new NotFoundException('Investment opportunity not found');
        }
        if (opportunity.farm.ownerId === investorId) {
          return new ForbiddenException(
            "You cannot invest in your own farm's opportunity",
          );
        }
        if (opportunity.status !== InvestmentStatus.OPEN) {
          return new ConflictException(
            'This opportunity is not open for investment',
          );
        }
        if (
          opportunity.investmentDeadline !== null &&
          opportunity.investmentDeadline <= now
        ) {
          return new ConflictException('The investment deadline has passed');
        }
        if (units < opportunity.minUnitsPerInvestor) {
          return new BadRequestException(
            `You must reserve at least ${opportunity.minUnitsPerInvestor} units`,
          );
        }

        if (opportunity.maxUnitsPerInvestor !== null) {
          const held = await tx.investment.aggregate({
            where: {
              opportunityId,
              investorId,
              OR: [
                { status: InvestmentState.CONFIRMED },
                {
                  status: InvestmentState.PENDING_PAYMENT,
                  OR: [
                    { reservedUntil: { gt: now } },
                    {
                      payments: {
                        some: unresolvedPaymentWhere,
                      },
                    },
                  ],
                },
              ],
            },
            _sum: { units: true },
          });
          if (
            (held._sum.units ?? 0) + units >
            opportunity.maxUnitsPerInvestor
          ) {
            return new BadRequestException(
              `You can hold at most ${opportunity.maxUnitsPerInvestor} units in this opportunity`,
            );
          }
        }

        // The clock is read at the claim, after lock waits and validation.
        const [claim] = await tx.$queryRaw<{ claimedAt: Date }[]>`
        WITH claim_time AS MATERIALIZED (
          SELECT clock_timestamp() AT TIME ZONE 'UTC' AS "claimedAt"
        )
        UPDATE "investment_opportunities" AS opportunity
        SET "committedUnits" = opportunity."committedUnits" + ${units}::int
        FROM claim_time
        WHERE opportunity."id" = ${opportunityId}::uuid
          AND opportunity."status" = 'OPEN'
          AND (opportunity."investmentDeadline" IS NULL
            OR opportunity."investmentDeadline" > claim_time."claimedAt")
          AND opportunity."committedUnits"::bigint + ${units}::bigint <= opportunity."totalUnits"
        RETURNING claim_time."claimedAt"
      `;

        if (!claim) {
          return new ConflictException(
            'Not enough units are available, or the opportunity is no longer open for investment',
          );
        }

        const unitPriceSnapshot = new Prisma.Decimal(opportunity.unitPrice);
        const investment = await tx.investment.create({
          data: {
            opportunityId,
            investorId,
            idempotencyKey,
            units,
            unitPriceSnapshot,
            amount: unitPriceSnapshot.mul(units),
            status: InvestmentState.PENDING_PAYMENT,
            reservedUntil: new Date(
              claim.claimedAt.getTime() + this.reservationWindowMs,
            ),
          },
          include: INVESTMENT_INCLUDE,
        });

        const after = await tx.investmentOpportunity.findUnique({
          where: { id: opportunityId },
          select: { committedUnits: true, totalUnits: true },
        });

        if (after && after.committedUnits >= after.totalUnits) {
          await tx.investmentOpportunity.updateMany({
            where: { id: opportunityId, status: InvestmentStatus.OPEN },
            data: { status: InvestmentStatus.FULLY_SUBSCRIBED },
          });
        }

        return toInvestmentResponse(investment);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );

    if (result instanceof HttpException) throw result;
    return result;
  }

  async getReservationAllowance(investorId: string, opportunityId: string) {
    const opportunity = await this.prisma.investmentOpportunity.findFirst({
      where: { id: opportunityId, farm: { deletedAt: null } },
      select: { minUnitsPerInvestor: true, maxUnitsPerInvestor: true },
    });
    if (!opportunity) throw new NotFoundException('Investment opportunity not found');

    const now = await this.databaseNow(this.prisma);
    const held = await this.prisma.investment.aggregate({
      where: {
        opportunityId,
        investorId,
        OR: [
          { status: InvestmentState.CONFIRMED },
          {
            status: InvestmentState.PENDING_PAYMENT,
            OR: [
              { reservedUntil: { gt: now } },
              { payments: { some: unresolvedPaymentWhere } },
            ],
          },
        ],
      },
      _sum: { units: true },
    });
    const heldUnits = held._sum.units ?? 0;
    return {
      minUnitsPerInvestor: opportunity.minUnitsPerInvestor,
      maxUnitsPerInvestor: opportunity.maxUnitsPerInvestor,
      heldUnits,
      remainingUnits:
        opportunity.maxUnitsPerInvestor === null
          ? null
          : Math.max(0, opportunity.maxUnitsPerInvestor - heldUnits),
    };
  }

  async cancel(investorId: string, id: string) {
    const result = await this.prisma.$transaction(
      async (tx) => {
        const reference = await tx.investment.findFirst({
          where: { id, investorId },
          select: { opportunityId: true },
        });
        if (!reference) throw new NotFoundException('Investment not found');

        // Match the lock order used by reserve and the sweeper.
        await this.lockOpportunity(tx, reference.opportunityId);
        const investment = await tx.investment.findFirst({
          where: { id, investorId },
          include: INVESTMENT_INCLUDE,
        });
        if (!investment) throw new NotFoundException('Investment not found');
        if (investment.status === InvestmentState.CANCELLED) {
          return toInvestmentResponse(investment);
        }

        const now = await this.databaseNow(tx);
        if (
          investment.status === InvestmentState.PENDING_PAYMENT &&
          investment.reservedUntil !== null &&
          investment.reservedUntil <= now
        ) {
          await this.expireOpportunityReservations(
            tx,
            investment.opportunityId,
            now,
          );
          return new ConflictException('The reservation has expired');
        }

        const claimed = await tx.investment.updateMany({
          where: {
            id,
            investorId,
            status: InvestmentState.PENDING_PAYMENT,
            payments: {
              none: unresolvedPaymentWhere,
            },
          },
          data: { status: InvestmentState.CANCELLED, cancelledAt: now },
        });

        if (claimed.count === 0) {
          return new ConflictException(
            'Only reservations awaiting payment can be cancelled',
          );
        }

        await this.releaseUnits(
          tx,
          investment.opportunityId,
          investment.units,
          now,
        );

        const updated = await tx.investment.findUnique({
          where: { id },
          include: INVESTMENT_INCLUDE,
        });
        if (!updated) throw new NotFoundException('Investment not found');
        return toInvestmentResponse(updated);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );

    if (result instanceof HttpException) throw result;
    return result;
  }

  async markPaid(investmentId: string) {
    const investment = await this.prisma.investment.findUnique({
      where: { id: investmentId },
      include: INVESTMENT_INCLUDE,
    });

    if (!investment) {
      throw new NotFoundException('Investment not found');
    }

    if (investment.status === InvestmentState.CONFIRMED) {
      return toInvestmentResponse(investment);
    }

    if (investment.status !== InvestmentState.PENDING_PAYMENT) {
      throw new ConflictException(
        `A ${investment.status} investment cannot be paid`,
      );
    }

    const now = new Date();
    const claimed = await this.prisma.investment.updateMany({
      where: {
        id: investmentId,
        status: InvestmentState.PENDING_PAYMENT,
        OR: [{ reservedUntil: null }, { reservedUntil: { gt: now } }],
      },
      data: { status: InvestmentState.CONFIRMED, paidAt: now },
    });

    if (claimed.count === 0) {
      const latest = await this.prisma.investment.findUnique({
        where: { id: investmentId },
        include: INVESTMENT_INCLUDE,
      });

      if (latest?.status === InvestmentState.CONFIRMED) {
        return toInvestmentResponse(latest);
      }

      throw new ConflictException(
        'This reservation is expired or no longer payable',
      );
    }

    const updated = await this.prisma.investment.findUnique({
      where: { id: investmentId },
      include: INVESTMENT_INCLUDE,
    });

    if (!updated) {
      throw new NotFoundException('Investment not found');
    }

    return toInvestmentResponse(updated);
  }

  async listMine(investorId: string, query: QueryInvestmentsDto) {
    return this.findPage({ investorId }, query);
  }

  async getMine(investorId: string, id: string) {
    const investment = await this.prisma.investment.findFirst({
      where: { id, investorId },
      include: INVESTMENT_INCLUDE,
    });

    if (!investment) {
      throw new NotFoundException('Investment not found');
    }

    return toInvestmentResponse(investment);
  }

  async listForOpportunity(
    ownerId: string,
    opportunityId: string,
    query: QueryInvestmentsDto,
  ) {
    const opportunity = await this.prisma.investmentOpportunity.findFirst({
      where: { id: opportunityId, farm: { deletedAt: null } },
      select: { id: true, farm: { select: { ownerId: true } } },
    });

    if (!opportunity || opportunity.farm.ownerId !== ownerId) {
      throw new NotFoundException('Investment opportunity not found');
    }

    return this.findPage({ opportunityId }, query);
  }

  async listAll(query: QueryInvestmentsDto) {
    return this.findPage({}, query);
  }

  /** Reconciles overdue reservations using the same opportunity lock as reserve. */
  async expireReservations(now?: Date) {
    const cutoff = now ?? (await this.databaseNow(this.prisma));
    const opportunities = await this.prisma.investment.findMany({
      where: {
        status: InvestmentState.PENDING_PAYMENT,
        reservedUntil: { lte: cutoff },
        payments: {
          none: unresolvedPaymentWhere,
        },
      },
      distinct: ['opportunityId'],
      select: { opportunityId: true },
    });

    let expired = 0;
    for (const { opportunityId } of opportunities) {
      expired += await this.prisma.$transaction(
        async (tx) => {
          await this.lockOpportunity(tx, opportunityId);
          return this.expireOpportunityReservations(tx, opportunityId, cutoff);
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
      );
    }
    return { expired };
  }

  async databaseNow(tx: Prisma.TransactionClient) {
    const [row] = await tx.$queryRaw<[{ now: Date }]>`
      SELECT clock_timestamp() AT TIME ZONE 'UTC' AS "now"
    `;
    return row.now;
  }

  async lockOpportunity(tx: Prisma.TransactionClient, id: string) {
    // Serialize reopening rounds of the same farm and protect against soft deletion.
    await tx.$queryRaw`
      SELECT farm."id" FROM "farms" AS farm
      JOIN "investment_opportunities" AS opportunity ON opportunity."farmId" = farm."id"
      WHERE opportunity."id" = ${id}::uuid
      FOR NO KEY UPDATE OF farm
    `;
    await tx.$queryRaw`
      SELECT "id" FROM "investment_opportunities" WHERE "id" = ${id}::uuid FOR UPDATE
    `;
  }

  private async expireOpportunityReservations(
    tx: Prisma.TransactionClient,
    opportunityId: string,
    cutoff: Date,
  ) {
    const expired = await tx.investment.updateManyAndReturn({
      where: {
        opportunityId,
        status: InvestmentState.PENDING_PAYMENT,
        reservedUntil: { lte: cutoff },
        payments: {
          none: unresolvedPaymentWhere,
        },
      },
      data: { status: InvestmentState.EXPIRED },
      select: { units: true },
    });
    if (expired.length > 0) {
      const units = expired.reduce(
        (sum, reservation) => sum + reservation.units,
        0,
      );
      await this.releaseUnits(
        tx,
        opportunityId,
        units,
        await this.databaseNow(tx),
      );
    }
    return expired.length;
  }

  /**
   * Settles live rounds whose investment deadline has passed.
   *
   * A round whose confirmed funding fell short of its target is CANCELLED and
   * its CONFIRMED investments are REFUNDED (units released); otherwise it is
   * CLOSED. Idempotent: the status transition is claimed conditionally, so a
   * second run never refunds twice. No money actually moves here - that hooks
   * in where the refunds are marked.
   */
  async settleDueRounds(now = new Date()) {
    const due = await this.prisma.investmentOpportunity.findMany({
      where: {
        status: { in: SETTLEABLE_STATUSES },
        investmentDeadline: { lt: now },
      },
      select: { id: true, minFundingTarget: true },
    });

    let cancelled = 0;
    let closed = 0;

    for (const opportunity of due) {
      const outcome = await this.prisma.$transaction(async (tx) => {
        await this.lockOpportunity(tx, opportunity.id);
        const unresolvedPayment = await tx.payment.findFirst({
          where: {
            investment: { opportunityId: opportunity.id },
            ...unresolvedPaymentWhere,
          },
        });
        if (unresolvedPayment) return 'skipped';
        const funding = await tx.investment.aggregate({
          where: {
            opportunityId: opportunity.id,
            status: InvestmentState.CONFIRMED,
          },
          _sum: { amount: true },
        });
        const confirmedAmount = funding._sum.amount ?? new Prisma.Decimal(0);
        const target = opportunity.minFundingTarget;
        const failed = target !== null && confirmedAmount.lt(target);

        if (!failed) {
          const claim = await tx.investmentOpportunity.updateMany({
            where: { id: opportunity.id, status: { in: SETTLEABLE_STATUSES } },
            data: { status: InvestmentStatus.CLOSED, closedAt: now },
          });
          return claim.count > 0 ? 'closed' : 'skipped';
        }

        const claim = await tx.investmentOpportunity.updateMany({
          where: { id: opportunity.id, status: { in: SETTLEABLE_STATUSES } },
          data: { status: InvestmentStatus.CANCELLED, closedAt: now },
        });

        if (claim.count === 0) return 'skipped';

        const confirmed = await tx.investment.findMany({
          where: {
            opportunityId: opportunity.id,
            status: InvestmentState.CONFIRMED,
          },
          select: { units: true },
        });

        if (confirmed.length > 0) {
          await tx.investment.updateMany({
            where: {
              opportunityId: opportunity.id,
              status: InvestmentState.CONFIRMED,
            },
            data: {
              status: InvestmentState.REFUNDED,
              refundedAt: now,
            },
          });

          const units = confirmed.reduce(
            (total, investment) => total + investment.units,
            0,
          );
          await tx.$executeRaw`UPDATE "investment_opportunities" SET "committedUnits" = GREATEST("committedUnits" - ${units}::int, 0) WHERE "id" = ${opportunity.id}::uuid`;
        }

        return 'cancelled';
      });

      if (outcome === 'cancelled') cancelled += 1;
      if (outcome === 'closed') closed += 1;
    }

    return { cancelled, closed };
  }

  private async findPage(
    where: Prisma.InvestmentWhereInput,
    query: QueryInvestmentsDto,
  ) {
    const { page, limit } = query;

    const [investments, total] = await Promise.all([
      this.prisma.investment.findMany({
        where,
        include: INVESTMENT_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.investment.count({ where }),
    ]);

    return {
      items: investments.map(toInvestmentResponse),
      total,
      page,
      limit,
    };
  }

  private async releaseUnits(
    tx: Prisma.TransactionClient,
    opportunityId: string,
    units: number,
    now: Date,
  ) {
    await tx.$executeRaw`UPDATE "investment_opportunities" SET "committedUnits" = GREATEST("committedUnits" - ${units}::int, 0) WHERE "id" = ${opportunityId}::uuid`;

    const opportunity = await tx.investmentOpportunity.findUnique({
      where: { id: opportunityId },
      select: { farmId: true, status: true, investmentDeadline: true },
    });

    if (
      !opportunity ||
      opportunity.status !== InvestmentStatus.FULLY_SUBSCRIBED
    ) {
      return;
    }

    if (
      opportunity.investmentDeadline !== null &&
      opportunity.investmentDeadline <= now
    ) {
      return;
    }

    const anotherOpen = await tx.investmentOpportunity.findFirst({
      where: {
        farmId: opportunity.farmId,
        status: InvestmentStatus.OPEN,
        id: { not: opportunityId },
      },
      select: { id: true },
    });

    if (anotherOpen) return;

    await tx.investmentOpportunity.updateMany({
      where: { id: opportunityId, status: InvestmentStatus.FULLY_SUBSCRIBED },
      data: { status: InvestmentStatus.OPEN },
    });
  }
}
