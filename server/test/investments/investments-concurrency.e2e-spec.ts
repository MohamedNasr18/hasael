import { setTimeout as delay } from 'node:timers/promises';
import { ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { DatabaseModule } from '../../src/database/database.module.js';
import { AuthModule } from '../../src/modules/auth/auth.module.js';
import { InvestmentsModule } from '../../src/modules/investments/investments.module.js';
import { TokenService } from '../../src/modules/auth/services/token.service.js';
import { Prisma } from '../../src/generated/prisma/client.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../src/database/prisma.service.js';
import {
  FarmType,
  InvestmentState,
  InvestmentStatus,
  ReturnType,
  Role,
} from '../../src/generated/prisma/enums.js';
import { InvestmentsService } from '../../src/modules/investments/investments.service.js';
import { requireTestDatabase } from '../support/test-database-guard.mjs';

const testDb = process.env.HASAEL_RESERVATION_TEST_DATABASE_URL;

describe.skipIf(!testDb)(
  'Investment reservations (disposable PostgreSQL)',
  () => {
    const TOTAL_UNITS = 10;
    const ATTEMPTS = 14;

    let prisma: PrismaService;
    let secondPrisma: PrismaService;
    let service: InvestmentsService;
    let secondService: InvestmentsService;
    let app: INestApplication;
    let endpoint: string;

    let ownerId: string;
    let opportunityId: string;
    let investorIds: string[] = [];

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
        imports: [
          ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
          DatabaseModule,
          AuthModule,
          InvestmentsModule,
        ],
      }).compile();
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
      endpoint = (await app.getUrl()) + '/investments';
      prisma = app.get(PrismaService);
      service = app.get(InvestmentsService);
      secondPrisma = new PrismaService();
      secondService = new InvestmentsService(secondPrisma, new ConfigService());
      const suffix = randomUUID();

      const owner = await prisma.user.create({
        data: {
          fullName: 'Concurrency Owner',
          email: `owner-${suffix}@example.test`,
          roles: { create: [{ role: Role.FARM_OWNER }] },
        },
        select: { id: true },
      });
      ownerId = owner.id;

      const investorEmails: string[] = [];
      for (let index = 0; index < ATTEMPTS; index += 1) {
        investorEmails.push(`investor-${index}-${suffix}@example.test`);
      }

      const investors = await Promise.all(
        investorEmails.map((email) =>
          prisma.user.create({
            data: {
              fullName: 'Concurrency Investor',
              email,
              roles: { create: [{ role: Role.INVESTOR }] },
            },
            select: { id: true },
          }),
        ),
      );
      investorIds = investors.map((investor) => investor.id);

      const farm = await prisma.farm.create({
        data: {
          ownerId,
          name: `Concurrency Farm ${suffix}`,
          nameKey: `concurrency farm ${suffix}`,
          farmType: FarmType.CROPS,
        },
        select: { id: true },
      });

      const opportunity = await prisma.investmentOpportunity.create({
        data: {
          farmId: farm.id,
          title: 'Concurrency round',
          status: InvestmentStatus.OPEN,
          currency: 'EGP',
          landValue: '10000.00',
          totalUnits: TOTAL_UNITS,
          unitPrice: '100.00',
          minUnitsPerInvestor: 1,
          returnType: ReturnType.CASH,
          investmentDeadline: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
        select: { id: true },
      });
      opportunityId = opportunity.id;
    });

    afterAll(async () => {
      try {
        if (ownerId) {
          await prisma.investment.deleteMany({
            where: { opportunity: { farm: { ownerId } } },
          });
          await prisma.user.deleteMany({
            where: { id: { in: [ownerId, ...investorIds] } },
          });
        }
      } finally {
        await secondPrisma?.onApplicationShutdown();
        await app?.close();
        vi.unstubAllEnvs();
      }
    });

    const newRound = (
      options: Partial<
        Pick<
          Prisma.InvestmentOpportunityCreateInput,
          'totalUnits' | 'maxUnitsPerInvestor' | 'investmentDeadline' | 'status'
        >
      > = {},
    ) =>
      prisma.investmentOpportunity.create({
        data: {
          title: 'Reservation hardening round',
          status: InvestmentStatus.OPEN,
          landValue: '10000.00',
          totalUnits: 10,
          unitPrice: '100.25',
          returnType: ReturnType.CASH,
          ...options,
          farm: {
            create: { name: randomUUID(), ownerId, farmType: FarmType.CROPS },
          },
        },
      });

    async function makeOverdue(id: string) {
      await prisma.$executeRaw`UPDATE "investments"
      SET "reservedUntil" = (clock_timestamp() AT TIME ZONE 'UTC') - interval '1 second'
      WHERE "id" = ${id}::uuid`;
    }

    async function holdThroughDeadline(
      tx: Prisma.TransactionClient,
      deadline: Date,
    ) {
      let waiting = false;
      for (let i = 0; i < 30 && !waiting; i++) {
        const [row] = await tx.$queryRaw<[{ waiting: boolean }]>`
      SELECT EXISTS (SELECT 1 FROM pg_locks
        WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))) AS waiting
    `;
        waiting = row.waiting;
        if (!waiting) await delay(15);
      }
      const [{ now }] = await tx.$queryRaw<
        [{ now: Date }]
      >`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS "now"`;
      expect(waiting).toBe(true);
      expect(now.getTime()).toBeLessThan(deadline.getTime());
      await delay(deadline.getTime() - now.getTime() + 25);
    }

    async function authCookie(userId: string, activeRole: Role) {
      const session = await prisma.userSession.create({
        data: { userId, activeRole, expiresAt: new Date(Date.now() + 60_000) },
      });
      const token = await app.get(TokenService).generateAccessToken({
        sub: userId,
        sessionId: session.id,
        activeRole,
      });
      return 'accessToken=' + token;
    }

    function postReservation(
      body: { opportunityId: string; units: number },
      cookie?: string,
      key?: string,
    ) {
      const headers = new Headers({ 'Content-Type': 'application/json' });
      if (cookie) headers.set('Cookie', cookie);
      if (key) headers.set('Idempotency-Key', key);
      return fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
    }

    it('never oversells when many investors race for the last units', async () => {
      const results = await Promise.allSettled(
        investorIds.map((investorId) =>
          service.reserve(investorId, { opportunityId, units: 1 }),
        ),
      );

      const fulfilled = results.filter(
        (result) => result.status === 'fulfilled',
      );
      const rejected = results.filter(
        (result): result is PromiseRejectedResult =>
          result.status === 'rejected',
      );

      expect(fulfilled).toHaveLength(TOTAL_UNITS);
      expect(rejected).toHaveLength(ATTEMPTS - TOTAL_UNITS);
      rejected.forEach((result) =>
        expect(result.reason).toBeInstanceOf(ConflictException),
      );

      const opportunity = await prisma.investmentOpportunity.findUniqueOrThrow({
        where: { id: opportunityId },
        select: { committedUnits: true, status: true },
      });
      expect(opportunity.committedUnits).toBe(TOTAL_UNITS);
      expect(opportunity.status).toBe(InvestmentStatus.FULLY_SUBSCRIBED);

      const investments = await prisma.investment.findMany({
        where: { opportunityId },
        select: { units: true, status: true },
      });
      expect(investments).toHaveLength(TOTAL_UNITS);
      expect(
        investments.every(
          (investment) => investment.status === InvestmentState.PENDING_PAYMENT,
        ),
      ).toBe(true);
      expect(
        investments.reduce((total, investment) => total + investment.units, 0),
      ).toBe(TOTAL_UNITS);
    });

    it('serializes the cumulative maximum across separate clients', async () => {
      const round = await newRound({ maxUnitsPerInvestor: 4 });
      const investor = investorIds[0];
      const confirmed = await service.reserve(investor, {
        opportunityId: round.id,
        units: 1,
      });
      // Seed a historical confirmed investment without invoking a payment workflow.
      await prisma.investment.update({
        where: { id: confirmed.id },
        data: { status: InvestmentState.CONFIRMED },
      });

      const request = { opportunityId: round.id, units: 2 };
      const results = await Promise.allSettled([
        service.reserve(investor, request),
        secondService.reserve(investor, request),
      ]);
      const rejected = results.find((result) => result.status === 'rejected');
      expect(rejected?.reason).toBeInstanceOf(BadRequestException);
      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      await expect(
        service.reserve(investor, { ...request, units: 1 }),
      ).resolves.toMatchObject({
        status: InvestmentState.PENDING_PAYMENT,
      });
      await expect(
        secondService.reserve(investor, { ...request, units: 1 }),
      ).rejects.toThrow(BadRequestException);
      expect(
        (
          await prisma.investmentOpportunity.findUniqueOrThrow({
            where: { id: round.id },
          })
        ).committedUnits,
      ).toBe(4);
    });

    it('reconciles a fully held round before the next reservation calculates capacity', async () => {
      const round = await newRound({ totalUnits: 2, maxUnitsPerInvestor: 2 });
      const request = { opportunityId: round.id, units: 2 };
      const old = await service.reserve(investorIds[0], request, 'overdue');
      await makeOverdue(old.id);
      const replacement = await secondService.reserve(
        investorIds[0],
        request,
        'replacement',
      );
      expect(replacement.id).not.toBe(old.id);
      expect(replacement.status).toBe(InvestmentState.PENDING_PAYMENT);
      expect(await service.getMine(investorIds[0], old.id)).toMatchObject({
        status: InvestmentState.EXPIRED,
      });
      expect(
        await service.reserve(investorIds[0], request, 'overdue'),
      ).toMatchObject({
        id: old.id,
        status: InvestmentState.EXPIRED,
      });
      expect(
        await prisma.investmentOpportunity.findUniqueOrThrow({
          where: { id: round.id },
        }),
      ).toMatchObject({
        committedUnits: 2,
        status: InvestmentStatus.FULLY_SUBSCRIBED,
      });
    });

    it('commits inventory reconciliation even if the new request cannot be fulfilled', async () => {
      const round = await newRound({ totalUnits: 2 });
      const held = await service.reserve(investorIds[0], {
        opportunityId: round.id,
        units: 2,
      });
      await makeOverdue(held.id);
      await expect(
        service.reserve(investorIds[1], { opportunityId: round.id, units: 3 }),
      ).rejects.toThrow(ConflictException);
      expect(await service.getMine(investorIds[0], held.id)).toMatchObject({
        status: InvestmentState.EXPIRED,
      });
      expect(
        await prisma.investmentOpportunity.findUniqueOrThrow({
          where: { id: round.id },
        }),
      ).toMatchObject({
        committedUnits: 0,
        status: InvestmentStatus.OPEN,
      });
    });

    it('releases overdue units exactly once when cancellation and two sweepers race', async () => {
      const round = await newRound();
      const reserve = (userId: string, units: number) =>
        service.reserve(userId, { opportunityId: round.id, units });
      const overdue = await reserve(investorIds[0], 4);
      const live = await reserve(investorIds[1], 3);
      await makeOverdue(overdue.id);

      const outcomes = await Promise.allSettled([
        service.cancel(investorIds[0], overdue.id),
        service.expireReservations(),
        secondService.expireReservations(),
      ]);
      expect(outcomes[0]).toMatchObject({
        status: 'rejected',
        reason: expect.any(ConflictException),
      });
      expect(
        outcomes.slice(1).every((result) => result.status === 'fulfilled'),
      ).toBe(true);
      expect(await service.getMine(investorIds[0], overdue.id)).toMatchObject({
        status: InvestmentState.EXPIRED,
      });
      expect(await service.getMine(investorIds[1], live.id)).toMatchObject({
        status: InvestmentState.PENDING_PAYMENT,
      });
      expect(await service.expireReservations()).toEqual({ expired: 0 });
      expect(
        (
          await prisma.investmentOpportunity.findUniqueOrThrow({
            where: { id: round.id },
          })
        ).committedUnits,
      ).toBe(3);
    });

    it('has exactly one sweeper claim an expired hold and reopens the round', async () => {
      const round = await newRound({ totalUnits: 2 });
      const held = await service.reserve(investorIds[0], {
        opportunityId: round.id,
        units: 2,
      });
      await makeOverdue(held.id);
      const [first, second] = await Promise.all([
        service.expireReservations(),
        secondService.expireReservations(),
      ]);
      expect(first.expired + second.expired).toBe(1);
      expect(
        await prisma.investmentOpportunity.findUniqueOrThrow({
          where: { id: round.id },
        }),
      ).toMatchObject({
        committedUnits: 0,
        status: InvestmentStatus.OPEN,
      });
    });

    it('releases reservations on two full rounds without opening both on one farm', async () => {
      const first = await newRound({ totalUnits: 1 });
      const left = await service.reserve(investorIds[0], {
        opportunityId: first.id,
        units: 1,
      });
      const second = await prisma.investmentOpportunity.create({
        data: {
          farmId: first.farmId,
          title: 'Second round on the same farm',
          status: InvestmentStatus.OPEN,
          unitPrice: '100.25',
          landValue: '10000',
          returnType: ReturnType.CASH,
          totalUnits: 1,
        },
      });
      const right = await secondService.reserve(investorIds[1], {
        opportunityId: second.id,
        units: 1,
      });
      const cancelled = await Promise.all([
        service.cancel(investorIds[0], left.id),
        secondService.cancel(investorIds[1], right.id),
      ]);
      expect(cancelled.map(({ status }) => status)).toEqual([
        InvestmentState.CANCELLED,
        InvestmentState.CANCELLED,
      ]);
      const rounds = await prisma.investmentOpportunity.findMany({
        where: { farmId: first.farmId },
      });
      expect(rounds.map(({ committedUnits }) => committedUnits)).toEqual([
        0, 0,
      ]);
      expect(
        rounds.filter(({ status }) => status === InvestmentStatus.OPEN),
      ).toHaveLength(1);
    });

    it('does not consume the key after a failed attempt', async () => {
      const round = await newRound({ totalUnits: 1 });
      const body = { opportunityId: round.id, units: 2 };
      await expect(
        service.reserve(investorIds[0], body, 'required-retry'),
      ).rejects.toThrow(ConflictException);
      await expect(
        secondService.reserve(
          investorIds[0],
          { ...body, units: 1 },
          'required-retry',
        ),
      ).resolves.toMatchObject({ status: InvestmentState.PENDING_PAYMENT });
    });

    it('allows reservations before, and rejects at and after the deadline', async () => {
      const [{ now }] = await prisma.$queryRaw<
        [{ now: Date }]
      >`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS "now"`;
      const open = await newRound({
        investmentDeadline: new Date(now.getTime() + 60_000),
      });
      await expect(
        service.reserve(investorIds[0], { opportunityId: open.id, units: 1 }),
      ).resolves.toMatchObject({ status: InvestmentState.PENDING_PAYMENT });

      const past = await newRound({ investmentDeadline: now });
      // Supply the exact timestamp read from PostgreSQL to exercise equality deterministically.
      const clock = vi
        .spyOn(
          secondService as unknown as { databaseNow: () => Promise<Date> },
          'databaseNow',
        )
        .mockResolvedValueOnce(now);
      try {
        await expect(
          secondService.reserve(investorIds[0], {
            opportunityId: past.id,
            units: 1,
          }),
        ).rejects.toThrow('The investment deadline has passed');
      } finally {
        clock.mockRestore();
      }
      await expect(
        secondService.reserve(investorIds[0], {
          opportunityId: past.id,
          units: 1,
        }),
      ).rejects.toThrow('The investment deadline has passed');
      expect(
        await prisma.investment.count({ where: { opportunityId: past.id } }),
      ).toBe(0);
    });

    it('rejects a request that reaches the opportunity lock before the deadline and claims after it', async () => {
      const round = await newRound();
      const request = { opportunityId: round.id, units: 1 };
      const attempt = await prisma.$transaction(async (tx) => {
        const [{ deadline }] = await tx.$queryRaw<[{ deadline: Date }]>`
        UPDATE "investment_opportunities"
        SET "investmentDeadline" = (clock_timestamp() AT TIME ZONE 'UTC') + interval '1 second'
        WHERE "id" = ${round.id}::uuid RETURNING "investmentDeadline" AS "deadline"
      `;
        const result = secondService.reserve(investorIds[0], request).then(
          (reservation) => reservation,
          (error: unknown) => error,
        );
        await holdThroughDeadline(tx, deadline);
        return { result };
      });
      expect(await attempt.result).toBeInstanceOf(ConflictException);
      expect(
        await prisma.investment.count({ where: { opportunityId: round.id } }),
      ).toBe(0);
    });

    it('checks the deadline again in the inventory claim after reconciliation waits', async () => {
      const round = await newRound();
      const held = await service.reserve(investorIds[0], {
        opportunityId: round.id,
        units: 1,
      });
      await makeOverdue(held.id);
      const [{ deadline }] = await prisma.$queryRaw<[{ deadline: Date }]>`
        UPDATE "investment_opportunities"
        SET "investmentDeadline" = (clock_timestamp() AT TIME ZONE 'UTC') + interval '1 second'
        WHERE "id" = ${round.id}::uuid RETURNING "investmentDeadline" AS "deadline"
      `;
      const attempt = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "investments" WHERE "id" = ${held.id}::uuid FOR UPDATE`;
        const result = secondService
          .reserve(investorIds[1], { opportunityId: round.id, units: 1 })
          .then(
            (reservation) => reservation,
            (error: unknown) => error,
          );
        await holdThroughDeadline(tx, deadline);
        return { result };
      });

      expect(await attempt.result).toMatchObject({
        status: 409,
        message:
          'Not enough units are available, or the opportunity is no longer open for investment',
      });
      expect(await service.getMine(investorIds[0], held.id)).toMatchObject({
        status: InvestmentState.EXPIRED,
      });
      expect(
        await prisma.investment.count({ where: { opportunityId: round.id } }),
      ).toBe(1);
      expect(
        (
          await prisma.investmentOpportunity.findUniqueOrThrow({
            where: { id: round.id },
          })
        ).committedUnits,
      ).toBe(0);
    });

    it('rejects closed rounds and soft-deleted farms', async () => {
      const closed = await newRound({ status: InvestmentStatus.CLOSED });
      const deleted = await newRound();
      await prisma.farm.update({
        where: { id: deleted.farmId },
        data: { deletedAt: new Date() },
      });
      await expect(
        service.reserve(investorIds[0], { opportunityId: closed.id, units: 1 }),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.reserve(investorIds[0], {
          opportunityId: deleted.id,
          units: 1,
        }),
      ).rejects.toMatchObject({ status: 404 });
    });

    it('serializes identical keys, conflicts across payloads, and scopes keys to investors', async () => {
      const round = await newRound();
      const anotherRound = await newRound();
      const request = { opportunityId: round.id, units: 2 };
      const key = 'same-key';
      const investor = investorIds[0];
      const [original, replay] = await Promise.all([
        service.reserve(investor, request, key),
        secondService.reserve(investor, request, key),
      ]);
      expect(original.id).toBe(replay.id);
      expect(await service.reserve(investor, request, key)).toEqual(replay);
      await expect(
        service.reserve(investor, { ...request, units: 3 }, key),
      ).rejects.toThrow(ConflictException);
      await expect(
        secondService.reserve(
          investor,
          { ...request, opportunityId: anotherRound.id },
          key,
        ),
      ).rejects.toThrow(ConflictException);
      expect((await service.reserve(investorIds[1], request, key)).id).not.toBe(
        original.id,
      );
      expect(
        await prisma.investment.count({ where: { opportunityId: round.id } }),
      ).toBe(2);
    });

    it('claims a reused key only once when two opportunities race for it', async () => {
      const [first, second] = await Promise.all([newRound(), newRound()]);
      const results = await Promise.allSettled([
        service.reserve(
          investorIds[0],
          { opportunityId: first.id, units: 1 },
          'cross-round',
        ),
        secondService.reserve(
          investorIds[0],
          { opportunityId: second.id, units: 1 },
          'cross-round',
        ),
      ]);
      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      expect(
        results.find((result) => result.status === 'rejected')?.reason,
      ).toBeInstanceOf(ConflictException);
      expect(
        await prisma.investment.count({
          where: { opportunityId: { in: [first.id, second.id] } },
        }),
      ).toBe(1);
    });

    it('recovers a reservation through a fresh client after the first HTTP response body was discarded', async () => {
      const round = await newRound({ totalUnits: 1 });
      const cookie = await authCookie(investorIds[0], Role.INVESTOR);
      const request = { opportunityId: round.id, units: 1 };
      const response = await postReservation(
        request,
        cookie,
        'recover-lost-response',
      );
      expect(response.status).toBe(201);
      await response.body?.cancel();
      const freshPrisma = new PrismaService();
      try {
        const freshService = new InvestmentsService(
          freshPrisma,
          new ConfigService(),
        );
        const original = await freshService.reserve(
          investorIds[0],
          request,
          'recover-lost-response',
        );
        const replay = await postReservation(
          request,
          cookie,
          'recover-lost-response',
        );
        expect(replay.status).toBe(201);
        expect(await replay.json()).toMatchObject({
          id: original.id,
          units: 1,
          status: InvestmentState.PENDING_PAYMENT,
        });
        expect(
          await prisma.investment.count({ where: { opportunityId: round.id } }),
        ).toBe(1);
      } finally {
        await freshPrisma.onApplicationShutdown();
      }
    });

    it('uses JWT sessions and assigned roles, and hides another investor’s reservation', async () => {
      const round = await newRound();
      const request = { opportunityId: round.id, units: 1 };
      const investor = await authCookie(investorIds[0], Role.INVESTOR);
      const other = await authCookie(investorIds[1], Role.INVESTOR);
      const owner = await authCookie(ownerId, Role.FARM_OWNER);
      expect((await postReservation(request)).status).toBe(401);
      expect((await postReservation(request, owner)).status).toBe(403);
      expect((await postReservation(request, investor, 'bad key')).status).toBe(
        400,
      );
      expect(
        (await postReservation(request, investor, 'x'.repeat(129))).status,
      ).toBe(400);
      expect(
        (await postReservation({ ...request, units: 2_147_483_648 }, investor))
          .status,
      ).toBe(400);
      await prisma.userRole.create({
        data: { userId: investorIds[0], role: Role.FARM_OWNER },
      });
      const multiRole = await authCookie(investorIds[0], Role.FARM_OWNER);
      const response = await postReservation(request, multiRole, 'auth-test');
      expect(response.status).toBe(201);
      const { id } = await response.json();
      expect(
        (
          await postReservation(
            { ...request, units: 2 },
            multiRole,
            'auth-test',
          )
        ).status,
      ).toBe(409);
      expect(
        (await fetch(endpoint + '/me/' + id, { headers: { Cookie: other } }))
          .status,
      ).toBe(404);
      expect(
        (
          await fetch(endpoint + '/me/' + id + '/cancel', {
            method: 'POST',
            headers: { Cookie: other },
          })
        ).status,
      ).toBe(404);
      expect(
        (await fetch(endpoint + '/me/' + id, { headers: { Cookie: investor } }))
          .status,
      ).toBe(200);
    });
  },
);
