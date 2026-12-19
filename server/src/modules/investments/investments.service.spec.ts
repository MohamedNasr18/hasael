import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import {
  InvestmentState,
  InvestmentStatus,
} from '../../generated/prisma/enums.js';
import { InvestmentsService } from './investments.service.js';

const decimal = (value: string) => new Prisma.Decimal(value);

const openOpportunity = (overrides: Record<string, unknown> = {}) => ({
  id: 'opp-1',
  farmId: 'farm-1',
  status: InvestmentStatus.OPEN,
  totalUnits: 100,
  minUnitsPerInvestor: 1,
  investmentDeadline: null,
  maxUnitsPerInvestor: null,
  unitPrice: decimal('1000.00'),
  farm: { ownerId: 'owner-1' },
  ...overrides,
});

const storedInvestment = (overrides: Record<string, unknown> = {}) => ({
  id: 'inv-1',
  opportunityId: 'opp-1',
  investorId: 'investor-1',
  units: 5,
  unitPriceSnapshot: decimal('1000.00'),
  amount: decimal('5000.00'),
  status: InvestmentState.PENDING_PAYMENT,
  reservedUntil: new Date(Date.now() + 30 * 60_000),
  paidAt: null,
  cancelledAt: null,
  refundedAt: null,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  investor: { id: 'investor-1', fullName: 'Investor One' },
  opportunity: {
    id: 'opp-1',
    title: 'Round 1',
    farmId: 'farm-1',
    status: InvestmentStatus.OPEN,
    currency: 'EGP',
  },
  ...overrides,
});

describe('InvestmentsService', () => {
  const db = {
    payment: { findFirst: vi.fn() },
    investment: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      updateManyAndReturn: vi.fn(),
      count: vi.fn(),
      aggregate: vi.fn(),
    },
    investmentOpportunity: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
    },
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(),
  };

  const prisma = {
    ...db,
    $transaction: vi.fn((callback: (tx: typeof db) => unknown) => callback(db)),
  };

  const config = {
    get: vi.fn().mockReturnValue(undefined),
  };

  let service: InvestmentsService;

  beforeEach(() => {
    vi.resetAllMocks();
    db.payment.findFirst.mockResolvedValue(null);
    db.investment.updateManyAndReturn.mockResolvedValue([]);
    db.$queryRaw.mockImplementation(async (strings: TemplateStringsArray) => {
      const sql = strings.join('');
      if (sql.includes('RETURNING claim_time'))
        return [{ claimedAt: new Date() }];
      if (sql.includes('AS "now"')) return [{ now: new Date() }];
      return [];
    });
    service = new InvestmentsService(prisma as never, config as never);
  });

  describe('reserve', () => {
    it('snapshots the price and computes the amount server-side', async () => {
      db.investmentOpportunity.findFirst.mockResolvedValue(openOpportunity());
      db.$executeRaw.mockResolvedValue(1);
      db.investment.create.mockImplementation(
        async (args: { data: { units: number; amount: Prisma.Decimal } }) =>
          storedInvestment({
            units: args.data.units,
            amount: args.data.amount,
          }),
      );
      db.investmentOpportunity.findUnique.mockResolvedValue({
        committedUnits: 3,
        totalUnits: 100,
      });

      const result = await service.reserve('investor-1', {
        opportunityId: 'opp-1',
        units: 3,
      });

      expect(result.unitPriceSnapshot).toBe('1000.00');
      expect(result.amount).toBe('3000.00');
      expect(db.investment.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            units: 3,
            status: InvestmentState.PENDING_PAYMENT,
            reservedUntil: expect.any(Date),
          }),
        }),
      );
    });

    it('never oversells the last units under concurrent reservations', async () => {
      const total = 10;
      let committed = 0;

      db.investmentOpportunity.findFirst.mockImplementation(async () =>
        openOpportunity({ totalUnits: total }),
      );
      db.$queryRaw.mockImplementation(
        async (strings: TemplateStringsArray, units: number) => {
          const sql = strings.join('');
          if (sql.includes('AS "now"')) return [{ now: new Date() }];
          if (!sql.includes('RETURNING claim_time')) return [];
          if (committed + units > total) return [];
          committed += units;
          return [{ claimedAt: new Date() }];
        },
      );
      db.investment.create.mockImplementation(
        async (args: { data: { units: number; amount: Prisma.Decimal } }) =>
          storedInvestment({
            units: args.data.units,
            amount: args.data.amount,
          }),
      );
      db.investmentOpportunity.findUnique.mockImplementation(async () => ({
        committedUnits: committed,
        totalUnits: total,
      }));
      db.investmentOpportunity.updateMany.mockResolvedValue({ count: 1 });

      const attempts = Array.from({ length: 14 }, () =>
        service.reserve('investor-1', { opportunityId: 'opp-1', units: 1 }),
      );
      const results = await Promise.allSettled(attempts);

      const succeeded = results.filter((r) => r.status === 'fulfilled');
      const failed = results.filter(
        (r): r is PromiseRejectedResult => r.status === 'rejected',
      );

      expect(succeeded).toHaveLength(total);
      expect(failed).toHaveLength(14 - total);
      expect(committed).toBe(total);
      failed.forEach((result) =>
        expect(result.reason).toBeInstanceOf(ConflictException),
      );
      expect(db.investmentOpportunity.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { status: InvestmentStatus.FULLY_SUBSCRIBED },
        }),
      );
    });

    it('rejects investing in your own farm', async () => {
      db.investmentOpportunity.findFirst.mockResolvedValue(
        openOpportunity({ farm: { ownerId: 'investor-1' } }),
      );

      await expect(
        service.reserve('investor-1', { opportunityId: 'opp-1', units: 1 }),
      ).rejects.toThrow(ForbiddenException);
      expect(db.$executeRaw).not.toHaveBeenCalled();
    });

    it('rejects a reservation below the per-investor minimum', async () => {
      db.investmentOpportunity.findFirst.mockResolvedValue(
        openOpportunity({ minUnitsPerInvestor: 5 }),
      );

      await expect(
        service.reserve('investor-1', { opportunityId: 'opp-1', units: 2 }),
      ).rejects.toThrow(BadRequestException);
      expect(db.$executeRaw).not.toHaveBeenCalled();
    });

    it('rejects a reservation over the cumulative per-investor maximum', async () => {
      db.investmentOpportunity.findFirst.mockResolvedValue(
        openOpportunity({ maxUnitsPerInvestor: 10 }),
      );
      db.investment.aggregate.mockResolvedValue({ _sum: { units: 8 } });

      await expect(
        service.reserve('investor-1', { opportunityId: 'opp-1', units: 5 }),
      ).rejects.toThrow(BadRequestException);
      expect(db.$executeRaw).not.toHaveBeenCalled();
    });

    it('allows a reservation that reaches the cumulative maximum exactly', async () => {
      db.investmentOpportunity.findFirst.mockResolvedValue(
        openOpportunity({ maxUnitsPerInvestor: 10 }),
      );
      db.investment.aggregate.mockResolvedValue({ _sum: { units: 8 } });
      db.$executeRaw.mockResolvedValue(1);
      db.investment.create.mockResolvedValue(storedInvestment({ units: 2 }));
      db.investmentOpportunity.findUnique.mockResolvedValue({
        committedUnits: 2,
        totalUnits: 100,
      });

      await expect(
        service.reserve('investor-1', { opportunityId: 'opp-1', units: 2 }),
      ).resolves.toBeDefined();
    });

    it('ignores an expired-but-unswept reservation when checking the cap', async () => {
      db.investmentOpportunity.findFirst.mockResolvedValue(
        openOpportunity({ maxUnitsPerInvestor: 10 }),
      );
      const rows = [
        {
          status: InvestmentState.CONFIRMED,
          units: 6,
          reservedUntil: null as Date | null,
        },
        {
          status: InvestmentState.PENDING_PAYMENT,
          units: 3,
          reservedUntil: new Date(Date.now() - 60_000),
        },
      ];
      db.investment.aggregate.mockImplementation(
        async (args: {
          where: {
            OR?: Array<{
              status?: InvestmentState;
              reservedUntil?: { gt: Date };
              OR?: Array<{ reservedUntil?: { gt: Date } }>;
            }>;
          };
        }) => {
          const clauses = args.where.OR;
          const total = rows
            .filter((row) =>
              clauses
                ? clauses.some(
                    (clause) =>
                      clause.status === row.status &&
                      (clause.OR
                        ? clause.OR.some(
                            (part) =>
                              part.reservedUntil &&
                              row.reservedUntil !== null &&
                              row.reservedUntil > part.reservedUntil.gt,
                          )
                        : clause.reservedUntil === undefined ||
                          (row.reservedUntil !== null &&
                            row.reservedUntil > clause.reservedUntil.gt)),
                  )
                : true,
            )
            .reduce((sum, row) => sum + row.units, 0);

          return { _sum: { units: total === 0 ? null : total } };
        },
      );
      db.$executeRaw.mockResolvedValue(1);
      db.investment.create.mockResolvedValue(storedInvestment({ units: 3 }));
      db.investmentOpportunity.findUnique.mockResolvedValue({
        committedUnits: 3,
        totalUnits: 100,
      });

      await expect(
        service.reserve('investor-1', { opportunityId: 'opp-1', units: 3 }),
      ).resolves.toBeDefined();
      expect(db.investment.create).toHaveBeenCalled();
    });

    it('rejects a non-OPEN opportunity', async () => {
      db.investmentOpportunity.findFirst.mockResolvedValue(
        openOpportunity({ status: InvestmentStatus.CLOSED }),
      );

      await expect(
        service.reserve('investor-1', { opportunityId: 'opp-1', units: 1 }),
      ).rejects.toThrow(ConflictException);
    });

    it('returns a conflict when the atomic reservation matches no rows', async () => {
      db.investmentOpportunity.findFirst.mockResolvedValue(openOpportunity());
      db.$queryRaw.mockImplementation(async (strings: TemplateStringsArray) =>
        strings.join('').includes('AS "now"') ? [{ now: new Date() }] : [],
      );

      await expect(
        service.reserve('investor-1', { opportunityId: 'opp-1', units: 1 }),
      ).rejects.toThrow(ConflictException);
      expect(db.investment.create).not.toHaveBeenCalled();
    });

    it('rejects a reservation at the exact database deadline', async () => {
      const now = new Date();
      db.$queryRaw.mockResolvedValue([{ now }]);
      db.investmentOpportunity.findFirst.mockResolvedValue(
        openOpportunity({ investmentDeadline: now }),
      );
      await expect(
        service.reserve('investor-1', { opportunityId: 'opp-1', units: 1 }),
      ).rejects.toThrow('The investment deadline has passed');
      expect(db.investment.create).not.toHaveBeenCalled();
    });

    it('rejects a missing opportunity', async () => {
      db.investmentOpportunity.findFirst.mockResolvedValue(null);

      await expect(
        service.reserve('investor-1', { opportunityId: 'opp-1', units: 1 }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('cancel', () => {
    it('cancels a pending reservation and releases its units', async () => {
      db.investment.findFirst.mockResolvedValue(storedInvestment());
      db.investment.updateMany.mockResolvedValue({ count: 1 });
      db.$executeRaw.mockResolvedValue(1);
      db.investmentOpportunity.findUnique.mockResolvedValue({
        farmId: 'farm-1',
        status: InvestmentStatus.OPEN,
        investmentDeadline: null,
      });
      db.investment.findUnique.mockResolvedValue(
        storedInvestment({ status: InvestmentState.CANCELLED }),
      );

      const result = await service.cancel('investor-1', 'inv-1');

      expect(result.status).toBe(InvestmentState.CANCELLED);
      expect(db.investment.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: InvestmentState.PENDING_PAYMENT,
          }),
          data: expect.objectContaining({
            status: InvestmentState.CANCELLED,
            cancelledAt: expect.any(Date),
          }),
        }),
      );
      expect(db.$executeRaw).toHaveBeenCalled();
    });

    it('cannot cancel a CONFIRMED investment', async () => {
      db.investment.findFirst.mockResolvedValue(
        storedInvestment({ status: InvestmentState.CONFIRMED }),
      );
      db.investment.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.cancel('investor-1', 'inv-1')).rejects.toThrow(
        ConflictException,
      );
    });

    it("hides another investor's investment", async () => {
      db.investment.findFirst.mockResolvedValue(null);

      await expect(service.cancel('investor-2', 'inv-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('re-opens a FULLY_SUBSCRIBED round when units are released', async () => {
      db.investment.findFirst.mockResolvedValue(storedInvestment());
      db.investment.updateMany.mockResolvedValue({ count: 1 });
      db.$executeRaw.mockResolvedValue(1);
      db.investmentOpportunity.findUnique.mockResolvedValue({
        farmId: 'farm-1',
        status: InvestmentStatus.FULLY_SUBSCRIBED,
        investmentDeadline: null,
      });
      db.investmentOpportunity.findFirst.mockResolvedValue(null);
      db.investmentOpportunity.updateMany.mockResolvedValue({ count: 1 });
      db.investment.findUnique.mockResolvedValue(
        storedInvestment({ status: InvestmentState.CANCELLED }),
      );

      await service.cancel('investor-1', 'inv-1');

      expect(db.investmentOpportunity.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'opp-1', status: InvestmentStatus.FULLY_SUBSCRIBED },
          data: { status: InvestmentStatus.OPEN },
        }),
      );
    });

    it('does not re-open a round past its deadline', async () => {
      db.investment.findFirst.mockResolvedValue(storedInvestment());
      db.investment.updateMany.mockResolvedValue({ count: 1 });
      db.$executeRaw.mockResolvedValue(1);
      db.investmentOpportunity.findUnique.mockResolvedValue({
        farmId: 'farm-1',
        status: InvestmentStatus.FULLY_SUBSCRIBED,
        investmentDeadline: new Date(Date.now() - 60_000),
      });
      db.investment.findUnique.mockResolvedValue(
        storedInvestment({ status: InvestmentState.CANCELLED }),
      );

      await service.cancel('investor-1', 'inv-1');

      expect(db.investmentOpportunity.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('expireReservations', () => {
    it('expires overdue reservations and releases their units', async () => {
      db.investment.findMany.mockResolvedValue([{ opportunityId: 'opp-1' }]);
      db.investment.updateManyAndReturn.mockResolvedValue([{ units: 5 }]);
      db.$executeRaw.mockResolvedValue(1);
      db.investmentOpportunity.findUnique.mockResolvedValue({
        farmId: 'farm-1',
        status: InvestmentStatus.OPEN,
        investmentDeadline: null,
      });

      const result = await service.expireReservations(new Date());

      expect(result.expired).toBe(1);
      expect(db.investment.updateManyAndReturn).toHaveBeenCalledWith(
        expect.objectContaining({ data: { status: InvestmentState.EXPIRED } }),
      );
    });

    it('is idempotent: a second run claims nothing', async () => {
      db.investment.findMany
        .mockResolvedValueOnce([{ opportunityId: 'opp-1' }])
        .mockResolvedValueOnce([]);
      db.investment.updateManyAndReturn.mockResolvedValue([{ units: 5 }]);
      db.$executeRaw.mockResolvedValue(1);
      db.investmentOpportunity.findUnique.mockResolvedValue({
        farmId: 'farm-1',
        status: InvestmentStatus.OPEN,
        investmentDeadline: null,
      });

      const first = await service.expireReservations(new Date());
      const second = await service.expireReservations(new Date());

      expect(first.expired).toBe(1);
      expect(second.expired).toBe(0);
    });

    it('does not double-release when two runs overlap', async () => {
      db.investment.findMany.mockResolvedValue([{ opportunityId: 'opp-1' }]);
      db.investment.updateManyAndReturn
        .mockResolvedValueOnce([{ units: 5 }])
        .mockResolvedValueOnce([]);
      db.$executeRaw.mockResolvedValue(1);
      db.investmentOpportunity.findUnique.mockResolvedValue({
        farmId: 'farm-1',
        status: InvestmentStatus.OPEN,
        investmentDeadline: null,
      });

      const first = await service.expireReservations(new Date());
      const second = await service.expireReservations(new Date());

      expect(first.expired).toBe(1);
      expect(second.expired).toBe(0);
      expect(db.$executeRaw).toHaveBeenCalledTimes(1);
    });
  });

  describe('markPaid', () => {
    it('confirms a pending reservation', async () => {
      db.investment.findUnique
        .mockResolvedValueOnce(storedInvestment())
        .mockResolvedValueOnce(
          storedInvestment({
            status: InvestmentState.CONFIRMED,
            paidAt: new Date(),
          }),
        );
      db.investment.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.markPaid('inv-1');

      expect(result.status).toBe(InvestmentState.CONFIRMED);
      expect(db.investment.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: InvestmentState.CONFIRMED,
            paidAt: expect.any(Date),
          }),
        }),
      );
    });

    it('is idempotent for an already confirmed investment', async () => {
      db.investment.findUnique.mockResolvedValue(
        storedInvestment({ status: InvestmentState.CONFIRMED }),
      );

      const result = await service.markPaid('inv-1');

      expect(result.status).toBe(InvestmentState.CONFIRMED);
      expect(db.investment.updateMany).not.toHaveBeenCalled();
    });

    it('rejects paying an expired reservation', async () => {
      db.investment.findUnique.mockResolvedValue(
        storedInvestment({ status: InvestmentState.EXPIRED }),
      );

      await expect(service.markPaid('inv-1')).rejects.toThrow(
        ConflictException,
      );
    });

    it('rejects paying a cancelled reservation', async () => {
      db.investment.findUnique.mockResolvedValue(
        storedInvestment({ status: InvestmentState.CANCELLED }),
      );

      await expect(service.markPaid('inv-1')).rejects.toThrow(
        ConflictException,
      );
    });

    it('refuses to confirm a reservation that expired between read and write', async () => {
      db.investment.findUnique
        .mockResolvedValueOnce(storedInvestment())
        .mockResolvedValueOnce(
          storedInvestment({ status: InvestmentState.EXPIRED }),
        );
      db.investment.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.markPaid('inv-1')).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('settleDueRounds', () => {
    it('cancels the round and refunds confirmed investments when funding falls short', async () => {
      db.investmentOpportunity.findMany.mockResolvedValue([
        { id: 'opp-1', minFundingTarget: decimal('100000.00') },
      ]);
      db.investment.aggregate.mockResolvedValue({
        _sum: { amount: decimal('50000.00') },
      });
      db.investmentOpportunity.updateMany.mockResolvedValue({ count: 1 });
      db.investment.findMany.mockResolvedValue([{ units: 10 }, { units: 5 }]);
      db.investment.updateMany.mockResolvedValue({ count: 2 });
      db.$executeRaw.mockResolvedValue(1);

      const result = await service.settleDueRounds(new Date());

      expect(result).toEqual({ cancelled: 1, closed: 0 });
      expect(db.investmentOpportunity.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: InvestmentStatus.CANCELLED,
          }),
        }),
      );
      expect(db.investment.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { opportunityId: 'opp-1', status: InvestmentState.CONFIRMED },
          data: expect.objectContaining({
            status: InvestmentState.REFUNDED,
            refundedAt: expect.any(Date),
          }),
        }),
      );
      expect(db.$executeRaw).toHaveBeenCalledTimes(1);
    });

    it('closes the round normally when the funding target is met', async () => {
      db.investmentOpportunity.findMany.mockResolvedValue([
        { id: 'opp-1', minFundingTarget: decimal('100000.00') },
      ]);
      db.investment.aggregate.mockResolvedValue({
        _sum: { amount: decimal('150000.00') },
      });
      db.investmentOpportunity.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.settleDueRounds(new Date());

      expect(result).toEqual({ cancelled: 0, closed: 1 });
      expect(db.investmentOpportunity.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: InvestmentStatus.CLOSED }),
        }),
      );
      expect(db.investment.updateMany).not.toHaveBeenCalled();
    });

    it('closes a round with no funding target', async () => {
      db.investmentOpportunity.findMany.mockResolvedValue([
        { id: 'opp-1', minFundingTarget: null },
      ]);
      db.investment.aggregate.mockResolvedValue({ _sum: { amount: null } });
      db.investmentOpportunity.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.settleDueRounds(new Date());

      expect(result).toEqual({ cancelled: 0, closed: 1 });
    });

    it('is idempotent: an already settled round is skipped', async () => {
      db.investmentOpportunity.findMany.mockResolvedValue([
        { id: 'opp-1', minFundingTarget: decimal('100000.00') },
      ]);
      db.investment.aggregate.mockResolvedValue({
        _sum: { amount: decimal('1.00') },
      });
      db.investmentOpportunity.updateMany.mockResolvedValue({ count: 0 });

      const result = await service.settleDueRounds(new Date());

      expect(result).toEqual({ cancelled: 0, closed: 0 });
      expect(db.investment.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('price snapshot', () => {
    it('keeps amounts unchanged after the opportunity price changes', async () => {
      db.investmentOpportunity.findFirst.mockResolvedValue(
        openOpportunity({ unitPrice: decimal('1000.00') }),
      );
      db.$executeRaw.mockResolvedValue(1);
      db.investmentOpportunity.findUnique.mockResolvedValue({
        committedUnits: 5,
        totalUnits: 100,
      });
      db.investment.create.mockImplementation(
        async (args: {
          data: {
            units: number;
            unitPriceSnapshot: Prisma.Decimal;
            amount: Prisma.Decimal;
          };
        }) =>
          storedInvestment({
            units: args.data.units,
            unitPriceSnapshot: args.data.unitPriceSnapshot,
            amount: args.data.amount,
          }),
      );

      const created = await service.reserve('investor-1', {
        opportunityId: 'opp-1',
        units: 5,
      });
      expect(created.unitPriceSnapshot).toBe('1000.00');
      expect(created.amount).toBe('5000.00');

      db.investment.findFirst.mockResolvedValue(
        storedInvestment({
          unitPriceSnapshot: decimal('1000.00'),
          amount: decimal('5000.00'),
        }),
      );

      const reread = await service.getMine('investor-1', 'inv-1');
      expect(reread.unitPriceSnapshot).toBe('1000.00');
      expect(reread.amount).toBe('5000.00');
    });
  });

  describe('visibility', () => {
    it("lists only the investor's own investments", async () => {
      db.investment.findMany.mockResolvedValue([storedInvestment()]);
      db.investment.count.mockResolvedValue(1);

      await service.listMine('investor-1', { page: 1, limit: 20 });

      expect(db.investment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { investorId: 'investor-1' } }),
      );
    });

    it('hides an investment that belongs to another investor', async () => {
      db.investment.findFirst.mockResolvedValue(null);

      await expect(service.getMine('investor-2', 'inv-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('lists every investment for an admin', async () => {
      db.investment.findMany.mockResolvedValue([]);
      db.investment.count.mockResolvedValue(0);

      await service.listAll({ page: 1, limit: 20 });

      expect(db.investment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: {} }),
      );
    });

    it('exposes only the investor name to the farm owner', async () => {
      db.investmentOpportunity.findFirst.mockResolvedValue({
        id: 'opp-1',
        farm: { ownerId: 'owner-1' },
      });
      db.investment.findMany.mockResolvedValue([storedInvestment()]);
      db.investment.count.mockResolvedValue(1);

      const result = await service.listForOpportunity('owner-1', 'opp-1', {
        page: 1,
        limit: 20,
      });

      expect(result.items[0].investor).toEqual({
        id: 'investor-1',
        fullName: 'Investor One',
      });
      expect(result.items[0].investor).not.toHaveProperty('email');
    });

    it('hides an opportunity the owner does not own', async () => {
      db.investmentOpportunity.findFirst.mockResolvedValue({
        id: 'opp-1',
        farm: { ownerId: 'owner-2' },
      });

      await expect(
        service.listForOpportunity('owner-1', 'opp-1', { page: 1, limit: 20 }),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
