import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '../../generated/prisma/client.js';
import { InvestmentDashboardService } from './investment-dashboard.service.js';

describe('InvestmentDashboardService', () => {
  function fixture() {
    const asOf = new Date('2026-12-15T10:00:00.000Z');
    const tx = {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([{ asOf }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]),
      payment: { findMany: vi.fn().mockResolvedValue([]) },
      investment: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      farm: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
    };
    const transaction = vi.fn((callback: (db: typeof tx) => unknown) =>
      callback(tx),
    );
    return {
      asOf,
      tx,
      transaction,
      service: new InvestmentDashboardService({
        $transaction: transaction,
      } as never),
    };
  }

  it('returns empty sections for an investor with no eligible records', async () => {
    const { service, asOf, transaction } = fixture();
    expect(await service.getOverview('investor-id')).toEqual({
      asOf,
      portfolio: { capital: [], recentPayments: [] },
      activeReservations: { count: 0, units: 0, amounts: [], items: [] },
      confirmedInvestments: { count: 0, items: [] },
      recentActivity: [],
      farmsInvestedIn: { count: 0, items: [] },
    });
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'RepeatableRead',
    });
  });

  it('uses a shared cutoff for active totals and preview and scopes all reads to the investor', async () => {
    const { service, tx, asOf } = fixture();
    await service.getOverview('investor-id');
    const active = {
      investorId: 'investor-id',
      status: 'PENDING_PAYMENT',
      reservedUntil: { gt: asOf },
    };
    const confirmed = { investorId: 'investor-id', status: 'CONFIRMED' };
    const farms = {
      investmentOpportunities: { some: { investments: { some: confirmed } } },
    };

    expect(tx.$queryRaw.mock.calls[1]?.slice(1)).toEqual([
      'investor-id',
      'PENDING_PAYMENT',
      asOf.toISOString(),
    ]);
    expect(tx.$queryRaw.mock.calls[2]?.slice(1)).toEqual(['investor-id', 5]);
    expect(tx.investment.findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ where: active, take: 5 }),
    );
    expect(tx.investment.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ where: confirmed, take: 5 }),
    );
    expect(tx.investment.count).toHaveBeenCalledWith({ where: confirmed });
    expect(tx.farm.count).toHaveBeenCalledWith({ where: farms });
    expect(tx.farm.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: farms,
        take: 5,
        select: { id: true, name: true, deletedAt: true },
      }),
    );
  });

  it('formats exact decimal totals per currency and preserves unavailable farm names as null', async () => {
    const { service, tx, asOf } = fixture();
    tx.$queryRaw
      .mockReset()
      .mockResolvedValueOnce([{ asOf }])
      .mockResolvedValueOnce([
        {
          currency: 'EGP',
          amount: new Prisma.Decimal('0.30'),
          count: 2n,
          units: 3n,
        },
        {
          currency: 'USD',
          amount: new Prisma.Decimal('10000000000000.11'),
          count: 1n,
          units: 1n,
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    tx.farm.count.mockResolvedValue(1);
    tx.farm.findMany.mockResolvedValue([
      { id: 'farm-id', name: 'Archived Farm', deletedAt: asOf },
    ]);
    const result = await service.getOverview('investor-id');

    expect(result.activeReservations).toMatchObject({
      count: 3,
      units: 4,
      amounts: [
        { currency: 'EGP', amount: '0.30' },
        { currency: 'USD', amount: '10000000000000.11' },
      ],
    });
    expect(result.farmsInvestedIn).toEqual({
      count: 1,
      items: [{ farmId: 'farm-id', farmName: null }],
    });
  });
});
