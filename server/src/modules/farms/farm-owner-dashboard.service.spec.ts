import { describe, it, expect, vi, afterEach } from 'vitest';
import { Prisma } from '../../generated/prisma/client.js';
import { InvestmentStatus } from '../../generated/prisma/enums.js';
import {
  FarmOwnerDashboardService,
  commitmentMetrics,
} from './farm-owner-dashboard.service.js';
import {
  QueryOwnerFarmsDto,
  QueryOwnerOpportunitiesDto,
} from './dto/query-farm-owner.dto.js';

const scope = { ownerId: 'mine', deletedAt: null };
const decimal = (v: string) => new Prisma.Decimal(v);
function setup() {
  const farm = {
    aggregate: vi.fn().mockResolvedValue({
      _count: { _all: 0, sizeInHectares: 0 },
      _sum: { sizeInHectares: null },
    }),
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn(),
    count: vi.fn().mockResolvedValue(0),
  };
  const investmentOpportunity = {
    groupBy: vi.fn().mockResolvedValue([]),
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
  };
  const tx = { farm, investmentOpportunity };
  const db = {
    $transaction: vi.fn((arg) =>
      typeof arg === 'function' ? arg(tx) : Promise.all(arg),
    ),
    ...tx,
  };
  return {
    farm,
    opp: investmentOpportunity,
    service: new FarmOwnerDashboardService(db as never),
  };
}
const row = {
  id: 'opp',
  farmId: 'f',
  farm: { name: 'Farm' },
  status: 'OPEN',
  title: 'Corn',
  totalUnits: 3,
  unitPrice: decimal('1.25'),
  committedUnits: 1,
  investmentDeadline: null,
  expectedHarvestDate: null,
  endDate: null,
};
afterEach(() => vi.useRealTimers());
describe('owner portfolio', () => {
  it('returns explicit empty values', async () => {
    const { service } = setup();
    const result = await service.dashboard('mine');
    expect(result.summary).toEqual({
      totalFarms: 0,
      totalLandAreaHectares: '0.00',
      farmsWithoutArea: 0,
      totalOpportunities: 0,
      openOpportunities: 0,
    });
    expect(Object.values(result.opportunityStats)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(result.farms.items).toEqual([]);
    expect(result.recentOpportunities.items).toEqual([]);
    expect(result.upcomingEvents).toEqual([]);
  });
  it.each([
    [1, 0, null],
    [3, 0, null],
    [1, 1, '0.05'],
    [4, 2, '33.37'],
  ] as const)(
    'sums %i farms with %i known areas',
    async (total, known, sum) => {
      const { service, farm } = setup();
      farm.aggregate.mockResolvedValue({
        _count: { _all: total, sizeInHectares: known },
        _sum: { sizeInHectares: sum ? decimal(sum) : null },
      });
      expect((await service.dashboard('mine')).summary).toMatchObject({
        totalFarms: total,
        farmsWithoutArea: total - known,
        totalLandAreaHectares: sum,
      });
    },
  );
  it('scopes every query to live owned farms and counts all statuses independently of previews', async () => {
    const { service, farm, opp } = setup();
    opp.groupBy.mockResolvedValue(
      Object.values(InvestmentStatus).map((status, i) => ({
        status,
        _count: { _all: i + 1 },
      })),
    );
    const r = await service.dashboard('mine');
    expect(r.opportunityStats).toEqual({
      draft: 1,
      pendingReview: 2,
      open: 3,
      fullySubscribed: 4,
      closed: 5,
      cancelled: 6,
    });
    expect(r.summary).toMatchObject({
      openOpportunities: 3,
      totalOpportunities: 21,
    });
    expect(r.recentOpportunities.total).toBe(21);
    for (const mock of [farm.aggregate, farm.findMany])
      expect(mock.mock.calls[0][0].where).toEqual(scope);
    expect(opp.groupBy.mock.calls[0][0].where).toEqual({ farm: scope });
    expect(opp.findMany).toHaveBeenCalledTimes(4);
    for (const [args] of opp.findMany.mock.calls)
      expect(args).toMatchObject({ where: { farm: scope }, take: 5 });
  });
  it('merges future UTC events, caps results and flags expiration without changing OPEN', async () => {
    const now = new Date('2026-12-31T22:00:00Z');
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const { service, opp } = setup();
    const soon = new Date('2027-01-01T00:01:00+02:00');
    const later = new Date('2027-01-01T00:02:00+02:00');
    const last = new Date('2027-01-01T00:03:00+02:00');
    opp.findMany
      .mockResolvedValueOnce([
        { ...row, investmentDeadline: new Date(now.getTime() - 1) },
        row,
        { ...row, investmentDeadline: now },
      ])
      .mockResolvedValueOnce([row, { ...row, investmentDeadline: later }])
      .mockResolvedValueOnce([{ ...row, expectedHarvestDate: soon }])
      .mockResolvedValueOnce(
        Array.from({ length: 5 }, (_, i) => ({
          ...row,
          id: String(i),
          endDate: last,
        })),
      );
    const result = await service.dashboard('mine');
    expect(result.upcomingEvents.map((e) => e.type)).toEqual([
      'EXPECTED_HARVEST',
      'INVESTMENT_DEADLINE',
      'PLANNED_END',
      'PLANNED_END',
      'PLANNED_END',
    ]);
    expect(
      result.recentOpportunities.items.map((i) => i.isInvestmentDeadlinePassed),
    ).toEqual([true, false, true]);
    expect(result.recentOpportunities.items[0].status).toBe('OPEN');
    expect(opp.findMany.mock.calls[1][0].where).toMatchObject({
      status: 'OPEN',
      investmentDeadline: { gt: now },
    });
    expect(opp.findMany.mock.calls[2][0].where).toMatchObject({
      status: { in: ['OPEN', 'FULLY_SUBSCRIBED'] },
      expectedHarvestDate: { gt: now },
    });
    expect(opp.findMany.mock.calls[3][0].where.endDate).toEqual({ gt: now });
  });
  it('paginates matching live farms with counts and a stable tie breaker', async () => {
    const { service, farm } = setup();
    farm.findMany.mockResolvedValue([
      {
        sizeInHectares: decimal('2.50'),
        _count: { investmentOpportunities: 3 },
      },
    ]);
    farm.count.mockResolvedValue(8);
    const result = await service.farms(
      'mine',
      Object.assign(new QueryOwnerFarmsDto(), {
        page: 2,
        limit: 5,
        sortBy: 'name',
        sortOrder: 'asc',
        farmType: 'CROPS',
        search: 'corn',
      }),
    );
    expect(result).toEqual({
      items: [{ sizeInHectares: 2.5, opportunityCount: 3 }],
      page: 2,
      limit: 5,
      total: 8,
    });
    const args = farm.findMany.mock.calls[0][0];
    expect(args).toMatchObject({
      skip: 5,
      take: 5,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      where: {
        ...scope,
        farmType: 'CROPS',
        OR: [
          { name: { contains: 'corn', mode: 'insensitive' } },
          { city: { contains: 'corn' } },
          { country: { contains: 'corn' } },
        ],
      },
    });
    expect(farm.count).toHaveBeenCalledWith({ where: args.where });
  });
  it('returns 404 for a foreign or deleted farm without querying opportunities', async () => {
    const { service, farm, opp } = setup();
    farm.findFirst.mockResolvedValue(null);
    await expect(
      service.opportunities(
        'mine',
        Object.assign(new QueryOwnerOpportunitiesDto(), { farmId: 'foreign' }),
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(farm.findFirst.mock.calls[0][0].where).toEqual({
      ...scope,
      id: 'foreign',
    });
    expect(opp.findMany).not.toHaveBeenCalled();
    expect(opp.count).not.toHaveBeenCalled();
  });
  it('combines farm, status and title filters for both rows and total, showing returned draft feedback', async () => {
    const { service, farm, opp } = setup();
    farm.findFirst.mockResolvedValue({ id: 'f' });
    opp.findMany.mockResolvedValue([
      { ...row, status: 'DRAFT', rejectionReason: 'Revise' },
    ]);
    const r = await service.opportunities(
      'mine',
      Object.assign(new QueryOwnerOpportunitiesDto(), {
        farmId: 'f',
        search: 'Corn',
        status: 'DRAFT',
        page: 3,
      }),
    );
    const where = {
      farm: scope,
      farmId: 'f',
      status: 'DRAFT',
      title: { contains: 'Corn', mode: 'insensitive' },
    };
    expect(opp.findMany.mock.calls[0][0]).toMatchObject({
      where,
      skip: 40,
      take: 20,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    expect(opp.count).toHaveBeenCalledWith({ where });
    expect(r.items[0]).toMatchObject({
      farmName: 'Farm',
      rejectionReason: 'Revise',
      committedAmount: '1.25',
    });
  });
});
describe('commitments', () => {
  it.each([
    ['0.10', 3, 0, '0.00', '0.30', '0.00'],
    ['0.10', 3, 2, '0.20', '0.10', '66.67'],
    ['0.10', 3, 3, '0.30', '0.00', '100.00'],
    ['0.00', 3, 1, '0.00', '0.00', '0.00'],
    ['1.00', 0, 0, '0.00', '0.00', '0.00'],
    ['1.00', 32, 1, '1.00', '31.00', '3.13'],
    ['1.00', 2, 3, '3.00', '0.00', '100.00'],
  ] as const)(
    '%s x %i, committed %i',
    (price, total, committed, amount, remaining, progress) => {
      expect(commitmentMetrics(decimal(price), total, committed)).toMatchObject(
        {
          committedAmount: amount,
          remainingCommitmentAmount: remaining,
          commitmentProgressPercentage: progress,
        },
      );
    },
  );
  it('preserves cents beyond twenty significant digits', () => {
    expect(
      commitmentMetrics(decimal('9999999999999.99'), 1000000001, 0)
        .fundingTarget,
    ).toBe('10000000009999989999999.99');
  });
});
