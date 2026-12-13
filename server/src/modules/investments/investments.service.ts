import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '../../generated/prisma/client.js';
import {
  InvestmentState,
  InvestmentStatus,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../database/prisma.service.js';
import { parseDurationMs } from '../../common/utils/duration.js';
import { QueryInvestmentsDto } from './dto/query-investments.dto.js';
import { ReserveInvestmentDto } from './dto/reserve-investment.dto.js';

const DEFAULT_RESERVATION_WINDOW = '30m';
const DEFAULT_RESERVATION_WINDOW_MS = 30 * 60_000;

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

function decimalString(value: Prisma.Decimal): string {
  return new Prisma.Decimal(value).toFixed(2);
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

  async reserve(investorId: string, dto: ReserveInvestmentDto) {
    const { opportunityId, units } = dto;

    return this.prisma.$transaction(async (tx) => {
      const opportunity = await tx.investmentOpportunity.findFirst({
        where: { id: opportunityId, farm: { deletedAt: null } },
        select: {
          id: true,
          farmId: true,
          status: true,
          totalUnits: true,
          minUnitsPerInvestor: true,
          maxUnitsPerInvestor: true,
          unitPrice: true,
          farm: { select: { ownerId: true } },
        },
      });

      if (!opportunity) {
        throw new NotFoundException('Investment opportunity not found');
      }

      if (opportunity.farm.ownerId === investorId) {
        throw new ForbiddenException(
          "You cannot invest in your own farm's opportunity",
        );
      }

      if (opportunity.status !== InvestmentStatus.OPEN) {
        throw new ConflictException(
          'This opportunity is not open for investment',
        );
      }

      if (units < opportunity.minUnitsPerInvestor) {
        throw new BadRequestException(
          `You must reserve at least ${opportunity.minUnitsPerInvestor} units`,
        );
      }

      if (opportunity.maxUnitsPerInvestor !== null) {
        // Count confirmed units plus reservations that are still live. An
        // expired-but-unswept reservation no longer blocks the investor; its
        // committed units are still released by the sweeper.
        const now = new Date();
        const held = await tx.investment.aggregate({
          where: {
            opportunityId,
            investorId,
            OR: [
              { status: InvestmentState.CONFIRMED },
              {
                status: InvestmentState.PENDING_PAYMENT,
                reservedUntil: { gt: now },
              },
            ],
          },
          _sum: { units: true },
        });
        const alreadyHeld = held._sum.units ?? 0;

        if (alreadyHeld + units > opportunity.maxUnitsPerInvestor) {
          throw new BadRequestException(
            `You can hold at most ${opportunity.maxUnitsPerInvestor} units in this opportunity`,
          );
        }
      }

      // Atomic reservation: only succeeds while the round is OPEN and has room.
      const reserved = await tx.$executeRaw`UPDATE "investment_opportunities" SET "committedUnits" = "committedUnits" + ${units}::int WHERE "id" = ${opportunityId}::uuid AND "status" = 'OPEN' AND "committedUnits" + ${units}::int <= "totalUnits"`;

      if (reserved === 0) {
        throw new ConflictException(
          'Not enough units are available, or the opportunity is no longer open',
        );
      }

      const unitPriceSnapshot = new Prisma.Decimal(opportunity.unitPrice);

      const investment = await tx.investment.create({
        data: {
          opportunityId,
          investorId,
          units,
          unitPriceSnapshot,
          amount: unitPriceSnapshot.mul(units),
          status: InvestmentState.PENDING_PAYMENT,
          reservedUntil: new Date(Date.now() + this.reservationWindowMs),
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
    });
  }

  /** Cancels the investor's own reservation while it is still unpaid. */
  async cancel(investorId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const investment = await tx.investment.findFirst({
        where: { id, investorId },
        include: INVESTMENT_INCLUDE,
      });

      if (!investment) {
        throw new NotFoundException('Investment not found');
      }

      if (investment.status === InvestmentState.CANCELLED) {
        return toInvestmentResponse(investment);
      }

      const claimed = await tx.investment.updateMany({
        where: { id, investorId, status: InvestmentState.PENDING_PAYMENT },
        data: {
          status: InvestmentState.CANCELLED,
          cancelledAt: new Date(),
        },
      });

      if (claimed.count === 0) {
        throw new ConflictException(
          'Only reservations awaiting payment can be cancelled',
        );
      }

      await this.releaseUnits(tx, investment.opportunityId, investment.units);

      const updated = await tx.investment.findUnique({
        where: { id },
        include: INVESTMENT_INCLUDE,
      });

      if (!updated) {
        throw new NotFoundException('Investment not found');
      }

      return toInvestmentResponse(updated);
    });
  }

  /**
   * Internal payment step, reserved for the future payment webhook. Never
   * exposed on a route.
   *
   * Confirms a pending reservation, is idempotent, and refuses reservations
   * that already expired or were cancelled.
   */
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

  /** Investors of one opportunity, for the farm owner who owns it. */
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
      // Hide the round instead of revealing that it exists.
      throw new NotFoundException('Investment opportunity not found');
    }

    return this.findPage({ opportunityId }, query);
  }

  async listAll(query: QueryInvestmentsDto) {
    return this.findPage({}, query);
  }

  /**
   * Expires overdue unpaid reservations and releases their units.
   *
   * Idempotent and safe when two runs overlap: each reservation is claimed by
   * a conditional status update, so only one run ever releases its units.
   */
  async expireReservations(now = new Date()) {
    const candidates = await this.prisma.investment.findMany({
      where: {
        status: InvestmentState.PENDING_PAYMENT,
        reservedUntil: { lt: now },
      },
      select: { id: true, opportunityId: true, units: true },
    });

    let expired = 0;

    for (const candidate of candidates) {
      const didExpire = await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.investment.updateMany({
          where: {
            id: candidate.id,
            status: InvestmentState.PENDING_PAYMENT,
            reservedUntil: { lt: now },
          },
          data: { status: InvestmentState.EXPIRED },
        });

        if (claimed.count === 0) return false;

        await this.releaseUnits(tx, candidate.opportunityId, candidate.units);
        return true;
      });

      if (didExpire) expired += 1;
    }

    return { expired };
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
        const funding = await tx.investment.aggregate({
          where: {
            opportunityId: opportunity.id,
            status: InvestmentState.CONFIRMED,
          },
          _sum: { amount: true },
        });
        const confirmedAmount =
          funding._sum.amount ?? new Prisma.Decimal(0);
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

  /**
   * Gives back committed units and re-opens a FULLY_SUBSCRIBED round when it is
   * still before its deadline and no other round on the farm is open.
   */
  private async releaseUnits(
    tx: Prisma.TransactionClient,
    opportunityId: string,
    units: number,
  ) {
    await tx.$executeRaw`UPDATE "investment_opportunities" SET "committedUnits" = GREATEST("committedUnits" - ${units}::int, 0) WHERE "id" = ${opportunityId}::uuid`;

    const opportunity = await tx.investmentOpportunity.findUnique({
      where: { id: opportunityId },
      select: { farmId: true, status: true, investmentDeadline: true },
    });

    if (!opportunity || opportunity.status !== InvestmentStatus.FULLY_SUBSCRIBED) {
      return;
    }

    if (
      opportunity.investmentDeadline !== null &&
      opportunity.investmentDeadline < new Date()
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
