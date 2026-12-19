import { randomUUID } from 'node:crypto';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DatabaseModule } from '../../src/database/database.module.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import { Prisma } from '../../src/generated/prisma/client.js';
import {
  FarmType,
  InvestmentState,
  InvestmentStatus,
  ReturnType,
  Role,
} from '../../src/generated/prisma/enums.js';
import { AuthModule } from '../../src/modules/auth/auth.module.js';
import { TokenService } from '../../src/modules/auth/services/token.service.js';
import { InvestmentSweeperService } from '../../src/modules/investments/investment-sweeper.service.js';
import { CatalogController } from '../../src/modules/farms/catalog.controller.js';
import { CatalogService } from '../../src/modules/farms/catalog.service.js';
import { InvestmentsModule } from '../../src/modules/investments/investments.module.js';
import { requireTestDatabase } from '../support/test-database-guard.mjs';

const testDb = process.env.HASAEL_RESERVATION_TEST_DATABASE_URL;

describe.skipIf(!testDb)('Investor dashboard (disposable PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let endpoint: string;
  let investorCookie: string;
  let otherCookie: string;
  let emptyCookie: string;
  let ownerCookie: string;
  let multiRoleCookie: string;
  let otherId: string;
  let overdueId: string;
  let reservedId: string;
  let confirmedId: string;
  let cancelledId: string;
  let expiredId: string;
  let refundedId: string;
  let localFarmId: string;
  let foreignFarmId: string;
  let archivedFarmId: string;
  const base = Date.now();
  const at = (seconds: number) => new Date(base + seconds * 1000);

  async function account(roles: Role[], activeRole: Role) {
    const user = await prisma.user.create({
      data: {
        email: randomUUID() + '@example.test',
        fullName: 'Private Dashboard Account',
        roles: { create: roles.map((role) => ({ role })) },
        sessions: { create: { activeRole, expiresAt: at(600) } },
      },
      include: { sessions: true },
    });
    const token = await app.get(TokenService).generateAccessToken({
      sub: user.id,
      sessionId: user.sessions[0].id,
      activeRole,
    });
    return { id: user.id, cookie: 'accessToken=' + token };
  }

  async function opportunity(
    ownerId: string,
    name: string,
    currency: string,
    deletedAt: Date | null = null,
  ) {
    return prisma.investmentOpportunity.create({
      data: {
        title: deletedAt ? 'Archived opportunity' : name + ' opportunity',
        status: deletedAt ? InvestmentStatus.CLOSED : InvestmentStatus.OPEN,
        totalUnits: 1000,
        landValue: '1000.00',
        unitPrice: '0.10',
        returnType: ReturnType.CASH,
        currency,
        farm: {
          create: {
            name,
            ownerId,
            farmType: FarmType.CROPS,
            address: 'Private Dashboard Street',
            latitude: 29.305312,
            longitude: 30.823771,
            annualRevenue: '100.25',
            deletedAt,
          },
        },
      },
    });
  }

  beforeAll(async () => {
    vi.stubEnv(
      'DATABASE_URL',
      await requireTestDatabase('HASAEL_RESERVATION_TEST_DATABASE_URL', {
        prefix: 'hasael_reservation_test_',
      }),
    );
    vi.stubEnv('JWT_ACCESS_SECRET', randomUUID());
    vi.stubEnv('JWT_ACCESS_EXPIRES_IN', '5m');
    const module = await Test.createTestingModule({
      controllers: [CatalogController],
      providers: [CatalogService],
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        DatabaseModule,
        AuthModule,
        InvestmentsModule,
      ],
    })
      // Keep overdue fixtures unswept to verify the read endpoint applies its own cutoff.
      .overrideProvider(InvestmentSweeperService)
      .useValue({})
      .compile();
    app = module.createNestApplication({ logger: false });
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.listen(0, '127.0.0.1');
    endpoint = (await app.getUrl()) + '/investments/me';
    prisma = app.get(PrismaService);

    const owner = await account([Role.FARM_OWNER], Role.FARM_OWNER);
    const investor = await account(
      [Role.INVESTOR, Role.FARM_OWNER],
      Role.INVESTOR,
    );
    const other = await account([Role.INVESTOR], Role.INVESTOR);
    const empty = await account([Role.INVESTOR], Role.INVESTOR);
    ownerCookie = owner.cookie;
    investorCookie = investor.cookie;
    otherCookie = other.cookie;
    emptyCookie = empty.cookie;
    otherId = other.id;

    const local = await opportunity(owner.id, 'Delta Farm', 'EGP');
    const foreign = await opportunity(owner.id, 'Orchard Farm', 'USD');
    const archived = await opportunity(
      owner.id,
      'Archived Farm Name',
      'EGP',
      at(-30),
    );
    const unrelated = await opportunity(
      owner.id,
      'Another investor only',
      'EGP',
    );
    localFarmId = local.farmId;
    foreignFarmId = foreign.farmId;
    archivedFarmId = archived.farmId;

    const investment = (
      options: Partial<Prisma.InvestmentCreateManyInput> = {},
    ) => ({
      investorId: investor.id,
      opportunityId: local.id,
      status: InvestmentState.PENDING_PAYMENT,
      amount: '0.10',
      unitPriceSnapshot: '0.10',
      units: 1,
      reservedUntil: at(3600),
      createdAt: at(-3600),
      ...options,
    });

    await prisma.investment.createMany({
      data: Array.from({ length: 105 }, () => investment()),
    });
    reservedId = (
      await prisma.investment.create({
        data: investment({
          amount: '0.20',
          units: 2,
          createdAt: at(-1),
          idempotencyKey: 'dashboard-private-key',
        }),
      })
    ).id;
    await prisma.investment.create({
      data: investment({ opportunityId: foreign.id, amount: '0.30', units: 3 }),
    });
    overdueId = (
      await prisma.investment.create({
        data: investment({ reservedUntil: at(-0.5), amount: '10.00' }),
      })
    ).id;
    await prisma.investment.create({
      data: investment({ reservedUntil: null, amount: '20.00' }),
    });

    confirmedId = (
      await prisma.investment.create({
        data: investment({ status: InvestmentState.CONFIRMED, paidAt: at(-2) }),
      })
    ).id;
    await prisma.investment.createMany({
      data: [local.id, local.id, foreign.id, foreign.id, archived.id].map(
        (opportunityId) =>
          investment({
            opportunityId,
            status: InvestmentState.CONFIRMED,
            paidAt: at(-120),
          }),
      ),
    });
    cancelledId = (
      await prisma.investment.create({
        data: investment({
          status: InvestmentState.CANCELLED,
          cancelledAt: at(-3),
        }),
      })
    ).id;
    expiredId = (
      await prisma.investment.create({
        data: investment({
          status: InvestmentState.EXPIRED,
          reservedUntil: at(-3),
        }),
      })
    ).id;
    refundedId = (
      await prisma.investment.create({
        data: investment({
          status: InvestmentState.REFUNDED,
          paidAt: at(-100),
          refundedAt: at(-5),
        }),
      })
    ).id;
    await prisma.investment.createMany({
      data: [
        investment({
          investorId: otherId,
          opportunityId: unrelated.id,
          amount: '500.00',
        }),
        investment({
          investorId: otherId,
          opportunityId: unrelated.id,
          status: InvestmentState.CONFIRMED,
          paidAt: at(-0.25),
        }),
      ],
    });
    const switchSession = await prisma.userSession.create({
      data: {
        userId: investor.id,
        activeRole: Role.FARM_OWNER,
        expiresAt: at(600),
      },
    });
    multiRoleCookie =
      'accessToken=' +
      (await app.get(TokenService).generateAccessToken({
        sub: investor.id,
        sessionId: switchSession.id,
        activeRole: Role.FARM_OWNER,
      }));
  }, 30_000);

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  const getDashboard = (cookie?: string, query = '') =>
    fetch(endpoint + '/dashboard' + query, {
      headers: cookie ? { cookie } : undefined,
    });

  it('returns an empty overview and leaves the reservation routes usable', async () => {
    const response = await getDashboard(emptyCookie);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({
      asOf: expect.any(String),
      portfolio: { capital: [], recentPayments: [] },
      activeReservations: { count: 0, units: 0, amounts: [], items: [] },
      confirmedInvestments: { count: 0, items: [] },
      recentActivity: [],
      farmsInvestedIn: { count: 0, items: [] },
    });
    const detail = await fetch(endpoint + '/' + reservedId, {
      headers: { cookie: investorCookie },
    });
    expect(detail.status).toBe(200);
    expect((await detail.json()).id).toBe(reservedId);
  });

  it('requires an authenticated session and assigned active investor role', async () => {
    expect((await getDashboard()).status).toBe(401);
    expect((await getDashboard(ownerCookie)).status).toBe(403);
    const multiRole = await getDashboard(multiRoleCookie);
    expect(multiRole.status).toBe(403);
  });

  it('aggregates all active and confirmed holdings separately, with exact per-currency totals', async () => {
    const response = await getDashboard(investorCookie);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.activeReservations).toMatchObject({
      count: 107,
      units: 110,
      amounts: [
        { currency: 'EGP', amount: '10.70' },
        { currency: 'USD', amount: '0.30' },
      ],
    });
    expect(body.activeReservations.items).toHaveLength(5);
    expect(body.activeReservations.items[0]).toMatchObject({
      id: reservedId,
      status: InvestmentState.PENDING_PAYMENT,
      amount: '0.20',
      unitPriceSnapshot: '0.10',
      opportunity: { farmId: localFarmId, farmName: 'Delta Farm' },
    });
    for (const row of body.activeReservations.items) {
      expect(row.status).toBe(InvestmentState.PENDING_PAYMENT);
      expect(Date.parse(row.reservedUntil)).toBeGreaterThan(
        Date.parse(body.asOf),
      );
    }
    expect(body.confirmedInvestments.count).toBe(6);
    expect(body.confirmedInvestments.items).toHaveLength(5);
    expect(body.confirmedInvestments.items[0].id).toBe(confirmedId);
    expect(
      body.confirmedInvestments.items.every(
        (row: { status: string }) => row.status === InvestmentState.CONFIRMED,
      ),
    ).toBe(true);
    expect(
      await prisma.investment.findUniqueOrThrow({ where: { id: overdueId } }),
    ).toMatchObject({
      status: InvestmentState.PENDING_PAYMENT,
    });
    if (process.env.HASAEL_DASHBOARD_EXAMPLE === '1') {
      console.log(
        'Dashboard response excerpt',
        JSON.stringify({
          asOf: body.asOf,
          activeReservations: {
            ...body.activeReservations,
            items: body.activeReservations.items.slice(0, 1),
          },
          confirmedInvestments: { count: body.confirmedInvestments.count },
          recentActivity: body.recentActivity.slice(0, 1),
          farmsInvestedIn: body.farmsInvestedIn,
        }),
      );
    }
  });

  it('isolates records and exposes only deduplicated, safe confirmed farm names', async () => {
    const response = await getDashboard(
      investorCookie,
      '?investorId=' + otherId,
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.activeReservations.count).toBe(107);
    expect(body.confirmedInvestments.count).toBe(6);
    expect(body.farmsInvestedIn).toEqual({
      count: 3,
      items: [
        { farmId: localFarmId, farmName: 'Delta Farm' },
        { farmId: foreignFarmId, farmName: 'Orchard Farm' },
        { farmId: archivedFarmId, farmName: null },
      ].sort((a, b) => a.farmId.localeCompare(b.farmId)),
    });
    expect(JSON.stringify(body)).not.toMatch(
      /Another investor only|Private Dashboard|Archived Farm Name|ownerId|investorId|address|latitude|longitude|annualRevenue|idempotency|dashboard-private-key/,
    );
    const other = await getDashboard(otherCookie);
    expect(other.status).toBe(200);
    expect(await other.json()).toMatchObject({
      activeReservations: {
        count: 1,
        amounts: [{ currency: 'EGP', amount: '500.00' }],
      },
      confirmedInvestments: { count: 1 },
      farmsInvestedIn: { count: 1 },
    });
  });

  it('returns five actual lifecycle events ordered by timestamp and a stable tie-breaker', async () => {
    const response = await getDashboard(investorCookie);
    expect(response.status).toBe(200);
    const { recentActivity } = await response.json();
    const event = (investmentId: string, type: string, time: number) => ({
      investmentId,
      type,
      opportunityTitle: 'Delta Farm opportunity',
      occurredAt: at(time).toISOString(),
    });
    const tied = [
      event(cancelledId, 'CANCELLED', -3),
      event(expiredId, 'EXPIRED', -3),
    ].sort((a, b) => b.investmentId.localeCompare(a.investmentId));
    expect(recentActivity).toEqual([
      event(reservedId, 'RESERVED', -1),
      event(confirmedId, 'CONFIRMED', -2),
      ...tied,
      event(refundedId, 'REFUND_RECORDED', -5),
    ]);
  });
  it('keeps historical portfolio capital independent of attempts and bounds recent payments to five', async () => {
    const before = await (await getDashboard(investorCookie)).json();
    expect(before.portfolio.capital.length).toBeGreaterThan(0);
    expect(
      before.portfolio.capital.reduce(
        (sum: number, row: { units: number }) => sum + row.units,
        0,
      ),
    ).toBeGreaterThan(0);
    await prisma.payment.createMany({
      data: Array.from({ length: 6 }, (_, index) => ({
        investmentId: confirmedId,
        amountMinor: 20n,
        currency: 'EGP',
        integrationId: 1,
        attempt: index + 1,
        status: 'FAILED' as const,
        createdAt: at(index),
      })),
    });
    const after = await (await getDashboard(investorCookie)).json();
    expect(after.portfolio.capital).toEqual(before.portfolio.capital);
    expect(after.portfolio.recentPayments).toHaveLength(5);
    expect(
      after.portfolio.recentPayments.every(
        (row: { status: string }) => row.status === 'FAILED',
      ),
    ).toBe(true);
    const other = await (await getDashboard(otherCookie)).json();
    expect(other.portfolio.recentPayments).toEqual([]);
  });
  it('requires an assigned and active investor role for confirmed portfolio reads', async () => {
    const read = (cookie?: string, params = '') =>
      fetch(endpoint + '/portfolio' + params, {
        headers: cookie ? { cookie } : undefined,
      });
    expect((await read()).status).toBe(401);
    expect((await read(ownerCookie)).status).toBe(403);
    expect((await read(multiRoleCookie)).status).toBe(403);
    const response = await read(emptyCookie);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({
      summary: { amounts: [], confirmedCount: 0, farmCount: 0 },
      farms: [],
      items: [],
      total: 0,
      page: 1,
      limit: 20,
    });
    expect((await read(investorCookie, '?investorId=' + otherId)).status).toBe(
      400,
    );
    expect((await read(investorCookie, '?sort=invalid')).status).toBe(400);
  });

  it('searches and filters the entire confirmed portfolio, preserves amounts and stable pagination', async () => {
    const read = async (params = '', cookie = investorCookie) => {
      const res = await fetch(endpoint + '/portfolio' + params, {
        headers: { cookie },
      });
      expect(res.status).toBe(200);
      return res.json();
    };
    const initial = await read('?limit=2');
    expect(initial.summary).toEqual({
      amounts: [
        { currency: 'EGP', amount: '0.40' },
        { currency: 'USD', amount: '0.20' },
      ],
      confirmedCount: 6,
      farmCount: 3,
    });
    expect(initial.farms).toHaveLength(3);
    expect(
      initial.farms.find(
        (row: { farmId: string }) => row.farmId === archivedFarmId,
      ).farmName,
    ).toBeNull();
    expect(initial.total).toBe(6);
    expect(initial.items[0]).toMatchObject({
      id: confirmedId,
      status: 'CONFIRMED',
      amount: '0.10',
      paidAt: at(-2).toISOString(),
    });
    const pages = await Promise.all(
      [1, 2, 3].map((page) => read('?limit=2&page=' + page)),
    );
    expect(
      new Set(
        pages.flatMap((page) =>
          page.items.map((item: { id: string }) => item.id),
        ),
      ).size,
    ).toBe(6);
    expect(
      pages.every(
        (page) =>
          JSON.stringify(page.summary) === JSON.stringify(initial.summary),
      ),
    ).toBe(true);
    const search = await read('?search=%20oRcHaRd%20&limit=1');
    expect(search.total).toBe(2);
    expect(search.items[0].opportunity.farmId).toBe(foreignFarmId);
    const next = await read('?search=orchard&limit=1&page=2');
    expect(next.items[0].id).not.toBe(search.items[0].id);
    const local = await read('?farmId=' + localFarmId);
    expect(local.total).toBe(3);
    expect(
      local.items.every(
        (item: { opportunity: { farmId: string } }) =>
          item.opportunity.farmId === localFarmId,
      ),
    ).toBe(true);
    expect(local.summary).toEqual(initial.summary);
    expect((await read('?search=Another%20investor')).total).toBe(0);
    expect((await read('?search=%25')).total).toBe(0);
    expect((await read('?search=Archived%20Farm%20Name')).total).toBe(0);
    expect((await read('?page=999&limit=2')).page).toBe(3);
    const other = await read('', otherCookie);
    expect(other.summary.confirmedCount).toBe(1);
    expect(other.items[0].id).not.toBe(confirmedId);
    expect(JSON.stringify(initial)).not.toMatch(
      /Private Dashboard|Archived Farm Name|ownerId|investorId|address|latitude|longitude|idempotency/,
    );
    // Isolated fixture price update proves historical snapshots are not recomputed.
    await prisma.investmentOpportunity.update({
      where: { id: initial.items[0].opportunity.id },
      data: { unitPrice: '999.00' },
    });
    await prisma.investment.update({
      where: { id: confirmedId },
      data: { amount: '0.30', unitPriceSnapshot: '0.30' },
    });
    const highest = await read('?sort=highest');
    expect(highest.items[0]).toMatchObject({
      id: confirmedId,
      amount: '0.30',
      unitPriceSnapshot: '0.30',
    });
    const lowest = await read('?sort=lowest');
    expect(
      lowest.items
        .filter(
          (row: { opportunity: { currency: string } }) =>
            row.opportunity.currency === 'EGP',
        )
        .at(-1).id,
    ).toBe(confirmedId);
    const oldest = await read('?sort=oldest');
    expect(oldest.items[0].paidAt).toBe(at(-120).toISOString());
    expect(oldest.items.at(-1).id).toBe(confirmedId);
    expect(highest.summary.amounts).toEqual([
      { currency: 'EGP', amount: '0.60' },
      { currency: 'USD', amount: '0.20' },
    ]);
  });
  it('returns precise farm metadata and the verified payment only for an owned confirmed investment', async () => {
    const read = (id: string, cookie?: string) =>
      fetch(endpoint + '/' + id + '/details', {
        headers: cookie ? { cookie } : undefined,
      });
    const investment = await prisma.investment.findUniqueOrThrow({
      where: { id: confirmedId },
    });
    await prisma.investmentOpportunity.update({
      where: { id: investment.opportunityId },
      data: { publishedAt: at(-120), reviewedAt: at(-120) },
    });
    const paid = await prisma.payment.create({
      data: {
        investmentId: confirmedId,
        amountMinor: 30n,
        currency: 'EGP',
        integrationId: 1,
        attempt: 7,
        status: 'SUCCEEDED',
        transactionId: 'fixture-verified-transaction',
        verifiedAt: investment.paidAt,
      },
    });
    await prisma.payment.create({
      data: {
        investmentId: confirmedId,
        amountMinor: 30n,
        currency: 'EGP',
        integrationId: 1,
        attempt: 8,
        status: 'SUCCEEDED',
        transactionId: 'fixture-duplicate-transaction',
        verifiedAt: at(-1),
        reconciliation: 'Review duplicate',
      },
    });
    const response = await read(confirmedId, investorCookie);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const body = await response.json();
    expect(body).toMatchObject({
      id: confirmedId,
      status: 'CONFIRMED',
      amount: '0.30',
      unitPrice: '0.30',
      reservedAt: investment.createdAt.toISOString(),
      confirmedAt: investment.paidAt?.toISOString(),
      farm: {
        name: 'Delta Farm',
        location: {
          coordinates: { latitude: 29.305312, longitude: 30.823771 },
          address: 'Private Dashboard Street',
        },
      },
      payment: {
        id: paid.id,
        amountMinor: '30',
        transactionId: 'fixture-verified-transaction',
        verifiedAt: investment.paidAt?.toISOString(),
        receiptEligible: true,
      },
      reconciliationRequired: true,
      opportunity: { available: true },
    });
    expect(body.paymentHistory).toHaveLength(8);
    expect(JSON.stringify(body)).not.toMatch(
      /investorId|ownerId|providerOrderId|providerIntentionId|hmac|reviewNote|annualRevenue/,
    );
    expect((await read(confirmedId)).status).toBe(401);
    expect((await read(confirmedId, ownerCookie)).status).toBe(403);
    expect((await read(confirmedId, multiRoleCookie)).status).toBe(403);
    expect((await read(confirmedId, otherCookie)).status).toBe(404);
    expect((await read(reservedId, investorCookie)).status).toBe(404);
    expect((await read(expiredId, investorCookie)).status).toBe(404);
    const publicResponse = await fetch(
      (await app.getUrl()) +
        '/investment-opportunities/catalog/' +
        investment.opportunityId,
    );
    expect(publicResponse.status).toBe(200);
    expect(JSON.stringify(await publicResponse.json())).not.toMatch(
      /latitude|longitude|Private Dashboard Street|29.305312|30.823771/,
    );
    const publicList = await fetch(
      (await app.getUrl()) + '/investment-opportunities/catalog',
    );
    expect(publicList.status).toBe(200);
    expect(JSON.stringify(await publicList.json())).not.toMatch(
      /latitude|longitude|Private Dashboard Street/,
    );
  });

  it('returns no fabricated coordinates or payment verification for missing or archived farm data', async () => {
    const portfolio = await (
      await fetch(endpoint + '/portfolio', {
        headers: { cookie: investorCookie },
      })
    ).json();
    const foreign = portfolio.items.find(
      (row: { opportunity: { farmId: string } }) =>
        row.opportunity.farmId === foreignFarmId,
    );
    const archived = portfolio.items.find(
      (row: { opportunity: { farmId: string } }) =>
        row.opportunity.farmId === archivedFarmId,
    );
    await prisma.farm.update({
      where: { id: foreignFarmId },
      data: { latitude: null, longitude: null },
    });
    const read = async (id: string) => {
      const res = await fetch(endpoint + '/' + id + '/details', {
        headers: { cookie: investorCookie },
      });
      expect(res.status).toBe(200);
      return res.json();
    };
    const missing = await read(foreign.id);
    expect(missing.farm.location.coordinates).toBeNull();
    expect(missing.payment).toBeNull();
    expect(missing.paymentHistory).toEqual([]);
    const archivedDetails = await read(archived.id);
    expect(archivedDetails.farm).toMatchObject({
      name: null,
      coverImageUrl: null,
      location: { address: null, coordinates: null },
    });
    expect(archivedDetails.opportunity.available).toBe(false);
  });
});
