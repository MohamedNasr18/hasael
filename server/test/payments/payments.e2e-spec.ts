import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHmac, randomUUID } from 'node:crypto';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { DatabaseModule } from '../../src/database/database.module.js';
import { AuthModule } from '../../src/modules/auth/auth.module.js';
import { TokenService } from '../../src/modules/auth/services/token.service.js';
import { PaymentsModule } from '../../src/modules/payments/payments.module.js';
import { PaymentProvider } from '../../src/modules/payments/paymob.provider.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../src/database/prisma.service.js';
import { InvestmentsService } from '../../src/modules/investments/investments.service.js';
import { PaymentsService } from '../../src/modules/payments/payments.service.js';
import {
  PaymobProvider,
  callbackFields,
  IntentionRejected,
} from '../../src/modules/payments/paymob.provider.js';
import { requireTestDatabase } from '../support/test-database-guard.mjs';

describe.skipIf(!process.env.HASAEL_PAYMENT_TEST_DATABASE_URL)(
  'Payments (disposable PostgreSQL)',
  () => {
    let db: PrismaService;
    let investments: InvestmentsService;
    let payments: PaymentsService;
    let investor: string;
    let opportunity: string;
    let order = 100;
    const provider = new PaymobProvider();
    beforeAll(async () => {
      vi.stubEnv(
        'DATABASE_URL',
        await requireTestDatabase('HASAEL_PAYMENT_TEST_DATABASE_URL', {
          prefix: 'hasael_payment_test_',
        }),
      );
      db = new PrismaService();
      investments = new InvestmentsService(db, new ConfigService());
      vi.spyOn(provider, 'config').mockReturnValue({
        secret: 'test',
        publicKey: 'test',
        hmac: 'test',
        integrationId: 12,
        notification: 'https://example.com',
        redirect: 'https://example.com',
      });
      vi.spyOn(provider, 'create').mockImplementation(async () => ({
        orderId: String(++order),
        intentionId: randomUUID(),
        checkoutUrl: 'https://accept.paymob.com/unifiedcheckout/',
      }));
      payments = new PaymentsService(db, investments, provider);
      const owner = await db.user.create({
        data: { fullName: 'Owner', email: `${randomUUID()}@example.test` },
      });
      const customer = await db.user.create({
        data: {
          fullName: 'Investor',
          email: `${randomUUID()}@example.test`,
          phone: '+201234567890',
        },
      });
      investor = customer.id;
      const farm = await db.farm.create({
        data: { name: 'Test farm', ownerId: owner.id, farmType: 'CROPS' },
      });
      const round = await db.investmentOpportunity.create({
        data: {
          farmId: farm.id,
          title: 'Test round',
          status: 'OPEN',
          totalUnits: 100,
          unitPrice: '10.25',
          landValue: '1025',
          returnType: 'CASH',
          minUnitsPerInvestor: 1,
        },
      });
      opportunity = round.id;
    });
    afterAll(async () => {
      await db?.onApplicationShutdown();
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    });
    function callback(
      orderId: number,
      id: number,
      success: boolean,
      amount = 2050,
    ) {
      return {
        id,
        order: { id: orderId },
        success,
        pending: false,
        is_auth: false,
        error_occured: false,
        is_standalone_payment: true,
        is_refunded: false,
        is_voided: false,
        has_parent_transaction: false,
        integration_id: 12,
        source_data: { type: 'card', pan: '1234', sub_type: 'Visa' },
        created_at: '2026-12-19T13:00:00Z',
        owner: 99,
        is_3d_secure: true,
        is_capture: false,
        currency: 'EGP',
        amount_cents: amount,
      };
    }
    function signature(event: ReturnType<typeof callback>) {
      const values = callbackFields.map((field) =>
        field
          .split('.')
          .reduce<unknown>(
            (value, key) => (value as Record<string, unknown>)[key],
            event,
          ),
      );
      return createHmac('sha512', 'test')
        .update(values.map(String).join(''))
        .digest('hex');
    }
    function deliver(event: ReturnType<typeof callback>) {
      return payments.webhook(
        { type: 'TRANSACTION', obj: event },
        signature(event),
      );
    }
    it('serializes initiation, computes exact amount, protects holds, confirms once, and enforces ownership', async () => {
      const reservation = await investments.reserve(investor, {
        opportunityId: opportunity,
        units: 2,
      });
      await expect(
        payments.initiate(randomUUID(), reservation.id),
      ).rejects.toThrow();
      const attempts = await Promise.all([
        payments.initiate(investor, reservation.id),
        payments.initiate(investor, reservation.id),
      ]);
      expect(attempts[0].id).toBe(attempts[1].id);
      expect(attempts[0].amountMinor).toBe('2050');
      expect(
        await db.payment.count({ where: { investmentId: reservation.id } }),
      ).toBe(1);
      await expect(
        investments.cancel(investor, reservation.id),
      ).rejects.toThrow();
      const payment = await db.payment.findUniqueOrThrow({
        where: { id: attempts[0].id },
      });
      const event = callback(Number(payment.providerOrderId), 7001, true);
      await Promise.all([deliver(event), deliver(event)]);
      expect((await investments.getMine(investor, reservation.id)).status).toBe(
        'CONFIRMED',
      );
      expect((await payments.detail(investor, payment.id)).status).toBe(
        'SUCCEEDED',
      );
      await expect(payments.detail(randomUUID(), payment.id)).rejects.toThrow();
      expect((await payments.list(randomUUID(), 1)).total).toBe(0);
    });
    it('tracks multiple card transactions in one intention and never downgrades success', async () => {
      const reservation = await investments.reserve(investor, {
        opportunityId: opportunity,
        units: 2,
      });
      const payment = await payments.initiate(investor, reservation.id);
      const orderId = Number(payment.providerOrderId);
      const decline = callback(orderId, 7002, false);
      await expect(
        payments.webhook({ type: 'TRANSACTION', obj: decline }, 'invalid'),
      ).rejects.toThrow();
      await deliver(decline);
      await deliver(decline);
      await deliver(callback(orderId, 7003, false));
      const waiting = await payments.detail(investor, payment.id);
      expect(waiting.status).toBe('PROCESSING');
      expect(waiting.retryEligible).toBe(false);
      expect((await payments.initiate(investor, reservation.id)).id).toBe(
        payment.id,
      );
      await expect(
        investments.cancel(investor, reservation.id),
      ).rejects.toThrow();
      const success = callback(orderId, 7005, true);
      await Promise.all([deliver(success), deliver(success)]);
      const confirmed = await investments.getMine(investor, reservation.id);
      expect(confirmed.status).toBe('CONFIRMED');
      await deliver(decline);
      await deliver(callback(orderId, 7006, false));
      const extra = callback(orderId, 7007, true);
      await deliver(extra);
      await deliver(extra);
      const final = await payments.detail(investor, payment.id);
      expect(final.status).toBe('SUCCEEDED');
      expect(final.transactionId).toBe('7005');
      expect(final.reconciliation).toBe('Additional successful transaction');
      expect(
        (final.history as { detail?: string }[]).filter(
          (e) => e.detail === '7007',
        ),
      ).toHaveLength(1);
      expect(
        (final.history as { detail?: string }[]).filter(
          (e) => e.detail === '7002',
        ),
      ).toHaveLength(1);
      expect(
        (final.history as { detail?: string }[]).map((e) => e.detail),
      ).toEqual(
        expect.arrayContaining(['7002', '7003', '7005', '7006', '7007']),
      );
      expect(
        (await investments.getMine(investor, reservation.id)).paidAt,
      ).toEqual(confirmed.paidAt);
      expect(
        await db.payment.count({
          where: { investmentId: reservation.id, status: 'SUCCEEDED' },
        }),
      ).toBe(1);
      expect(
        await db.investment.count({
          where: { id: reservation.id, status: 'CONFIRMED' },
        }),
      ).toBe(1);
      const another = await investments.reserve(investor, {
        opportunityId: opportunity,
        units: 2,
      });
      const anotherPayment = await payments.initiate(investor, another.id);
      await expect(
        deliver(callback(Number(anotherPayment.providerOrderId), 7002, true)),
      ).rejects.toThrow('Transaction identity mismatch');
    });
    it('permits retry only after a definite intention rejection and flags late success', async () => {
      const reservation = await investments.reserve(investor, {
        opportunityId: opportunity,
        units: 2,
      });
      vi.mocked(provider.create).mockRejectedValueOnce(new IntentionRejected());
      await expect(
        payments.initiate(investor, reservation.id),
      ).rejects.toThrow();
      const failed = await db.payment.findFirstOrThrow({
        where: { investmentId: reservation.id },
      });
      expect(failed.providerOrderId).toBeNull();
      expect((await payments.detail(investor, failed.id)).retryEligible).toBe(
        true,
      );
      const retry = await payments.initiate(investor, reservation.id);
      expect(retry.attempt).toBe(2);
      await db.investment.update({
        where: { id: reservation.id },
        data: { reservedUntil: new Date(Date.now() - 360000) },
      });
      await payments.markOverdue();
      expect((await payments.detail(investor, retry.id)).status).toBe(
        'UNKNOWN',
      );
      await investments.expireReservations();
      expect((await investments.getMine(investor, reservation.id)).status).toBe(
        'PENDING_PAYMENT',
      );
      await deliver(callback(Number(retry.providerOrderId), 7008, true));
      expect(
        (await payments.detail(investor, retry.id)).reconciliation,
      ).toBeTruthy();
      expect((await investments.getMine(investor, reservation.id)).status).toBe(
        'PENDING_PAYMENT',
      );
    });
    it('releases expired unpaid reservations without changing confirmed holdings', async () => {
      const old = await investments.reserve(investor, {
        opportunityId: opportunity,
        units: 2,
      });
      const before = await db.investmentOpportunity.findUniqueOrThrow({
        where: { id: opportunity },
      });
      const confirmedBefore = await db.investment.aggregate({
        where: { opportunityId: opportunity, status: 'CONFIRMED' },
        _sum: { units: true, amount: true },
      });
      await db.investment.update({
        where: { id: old.id },
        data: { reservedUntil: new Date(0) },
      });
      // Earlier late success may also release its expired hold. Check the invariant.
      await investments.expireReservations();
      expect((await investments.getMine(investor, old.id)).status).toBe(
        'EXPIRED',
      );
      const after = await db.investmentOpportunity.findUniqueOrThrow({
        where: { id: opportunity },
      });
      expect(after.committedUnits).toBeLessThanOrEqual(
        before.committedUnits - 2,
      );
      const held = await db.investment.aggregate({
        where: {
          opportunityId: opportunity,
          status: { in: ['PENDING_PAYMENT', 'CONFIRMED'] },
        },
        _sum: { units: true },
      });
      expect(after.committedUnits).toBe(held._sum.units);
      expect(
        await db.investment.aggregate({
          where: { opportunityId: opportunity, status: 'CONFIRMED' },
          _sum: { units: true, amount: true },
        }),
      ).toEqual(confirmedBefore);
    });
    it('rejects an incomplete billing profile before creating an attempt', async () => {
      const user = await db.user.create({
        data: {
          fullName: 'Missing phone',
          email: `${randomUUID()}@example.test`,
        },
      });
      const reservation = await investments.reserve(user.id, {
        opportunityId: opportunity,
        units: 2,
      });
      await expect(
        payments.initiate(user.id, reservation.id),
      ).rejects.toMatchObject({
        response: { code: 'PAYMENT_BILLING_PROFILE_REQUIRED' },
      });
      expect(
        await db.payment.count({ where: { investmentId: reservation.id } }),
      ).toBe(0);
    });
    it('protects a pre-audit declined intention and prevents a new checkout', async () => {
      const reservation = await investments.reserve(investor, {
        opportunityId: opportunity,
        units: 2,
      });
      const payment = await payments.initiate(investor, reservation.id);
      // Simulate the pre-audit database representation in this disposable database only.
      await db.payment.update({
        where: { id: payment.id },
        data: { status: 'FAILED', transactionId: '7010' },
      });
      expect((await payments.initiate(investor, reservation.id)).id).toBe(
        payment.id,
      );
      expect((await payments.detail(investor, payment.id)).retryEligible).toBe(
        false,
      );
      await expect(
        investments.cancel(investor, reservation.id),
      ).rejects.toThrow();
      await db.investment.update({
        where: { id: reservation.id },
        data: { reservedUntil: new Date(0) },
      });
      await investments.expireReservations();
      expect((await investments.getMine(investor, reservation.id)).status).toBe(
        'PENDING_PAYMENT',
      );
      await payments.markOverdue();
      expect((await payments.detail(investor, payment.id)).status).toBe(
        'UNKNOWN',
      );
    });
    it('flags amount mismatch without confirming investment', async () => {
      const reservation = await investments.reserve(investor, {
        opportunityId: opportunity,
        units: 2,
      });
      const payment = await payments.initiate(investor, reservation.id);
      await deliver(callback(Number(payment.providerOrderId), 7004, true, 100));
      expect(
        (await payments.detail(investor, payment.id)).reconciliation,
      ).toBeTruthy();
      expect((await investments.getMine(investor, reservation.id)).status).toBe(
        'PENDING_PAYMENT',
      );
    });
    it('requires authenticated ownership and assigned plus active ADMIN for monitoring', async () => {
      vi.stubEnv('JWT_ACCESS_SECRET', randomUUID());
      vi.stubEnv('JWT_ACCESS_EXPIRES_IN', '5m');
      const module = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
          DatabaseModule,
          AuthModule,
          PaymentsModule,
        ],
      })
        .overrideProvider(PaymentProvider)
        .useValue(provider)
        .compile();
      const app = module.createNestApplication({ logger: false });
      app.use(cookieParser());
      async function account(
        role: 'ADMIN' | 'INVESTOR' | 'FARM_OWNER',
        activeRole: 'ADMIN' | 'INVESTOR' | 'FARM_OWNER',
      ) {
        const user = await db.user.create({
          data: {
            fullName: 'Test role',
            email: `${randomUUID()}@example.test`,
            roles: { create: [{ role }] },
            sessions: {
              create: {
                activeRole,
                expiresAt: new Date(Date.now() + 600000),
              },
            },
          },
          include: { sessions: true },
        });
        const token = await app.get(TokenService).generateAccessToken({
          sub: user.id,
          sessionId: user.sessions[0].id,
          activeRole,
        });
        return { Cookie: 'accessToken=' + token };
      }
      try {
        await app.listen(0, '127.0.0.1');
        const endpoint = await app.getUrl();
        expect((await fetch(endpoint + '/payments/admin')).status).toBe(401);
        const adminHeaders = await account('ADMIN', 'ADMIN');
        const adminResponse = await fetch(endpoint + '/payments/admin', {
          headers: adminHeaders,
        });
        expect(adminResponse.status).toBe(200);
        const adminData = await adminResponse.json();
        expect(adminData.items).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              status: 'SUCCEEDED',
              transactionId: '7005',
            }),
          ]),
        );
        const succeeded = await db.payment.findFirstOrThrow({
          where: { transactionId: '7005' },
        });
        await db.userRole.create({
          data: { userId: investor, role: 'INVESTOR' },
        });
        const session = await db.userSession.create({
          data: {
            userId: investor,
            activeRole: 'INVESTOR',
            expiresAt: new Date(Date.now() + 600000),
          },
        });
        const ownToken = await app.get(TokenService).generateAccessToken({
          sub: investor,
          sessionId: session.id,
          activeRole: 'INVESTOR',
        });
        const ownHeaders = { Cookie: 'accessToken=' + ownToken };
        for (let reads = 0; reads < 2; reads++) {
          const own = await fetch(endpoint + '/payments/me/' + succeeded.id, {
            headers: ownHeaders,
          });
          expect(own.status).toBe(200);
          expect(await own.json()).toMatchObject({
            id: succeeded.id,
            status: 'SUCCEEDED',
            investment: { status: 'CONFIRMED' },
          });
        }
        const unrelated = await account('INVESTOR', 'INVESTOR');
        expect(
          (
            await fetch(endpoint + '/payments/me/' + succeeded.id, {
              headers: unrelated,
            })
          ).status,
        ).toBe(404);
        const farmer = await account('FARM_OWNER', 'FARM_OWNER');
        const cleanSuccess = await db.payment.findFirstOrThrow({
          where: { transactionId: '7001' },
        });
        const resultPath = (id: string) =>
          endpoint + '/payments/me/' + id + '/result';
        const receiptPath = (id: string, lang = 'en') =>
          endpoint + '/payments/' + id + '/receipt?lang=' + lang;
        expect((await fetch(resultPath(cleanSuccess.id))).status).toBe(401);
        expect(
          (await fetch(resultPath(cleanSuccess.id), { headers: unrelated }))
            .status,
        ).toBe(404);
        expect(
          (await fetch(resultPath(cleanSuccess.id), { headers: farmer }))
            .status,
        ).toBe(403);
        expect(
          (await fetch(resultPath(cleanSuccess.id), { headers: adminHeaders }))
            .status,
        ).toBe(403);
        const inactive = await account('INVESTOR', 'FARM_OWNER');
        expect(
          (await fetch(resultPath(cleanSuccess.id), { headers: inactive }))
            .status,
        ).toBe(403);
        const first = await fetch(resultPath(cleanSuccess.id), {
          headers: ownHeaders,
        });
        expect(first.status).toBe(200);
        expect(first.headers.get('cache-control')).toBe('no-store');
        const data = await first.json();
        expect(data).toMatchObject({
          id: cleanSuccess.id,
          verified: true,
          status: 'SUCCEEDED',
          receiptEligible: true,
          amountMinor: '2050',
          investment: { status: 'CONFIRMED', units: 2, unitPrice: '10.25' },
        });
        expect(data).not.toHaveProperty('providerIntentionId');
        expect(data).not.toHaveProperty('history');
        // Financial snapshot remains exact even if the current opportunity price changes.
        await db.investmentOpportunity.update({
          where: { id: opportunity },
          data: { unitPrice: '99.99' },
        });
        expect(
          await (
            await fetch(resultPath(cleanSuccess.id), { headers: ownHeaders })
          ).json(),
        ).toMatchObject({
          amountMinor: '2050',
          investment: { unitPrice: '10.25' },
        });
        const uncertain = await db.payment.findFirstOrThrow({
          where: { transactionId: '7008' },
        });
        expect(
          await (
            await fetch(resultPath(uncertain.id), { headers: ownHeaders })
          ).json(),
        ).toMatchObject({
          verified: true,
          reconciliationRequired: true,
          investment: { status: 'EXPIRED' },
        });
        for (const status of [
          'PENDING',
          'FAILED',
          'CANCELLED',
          'EXPIRED',
        ] as const) {
          const reservation = await investments.reserve(investor, {
            opportunityId: opportunity,
            units: 2,
          });
          const attempt = await db.payment.create({
            data: {
              investmentId: reservation.id,
              amountMinor: 19998n,
              currency: 'EGP',
              integrationId: 12,
              attempt: 1,
              status,
            },
          });
          if (status === 'EXPIRED') {
            await db.investment.update({
              where: { id: reservation.id },
              data: { reservedUntil: new Date(0) },
            });
            await investments.expireReservations();
          }
          const response = await fetch(resultPath(attempt.id), {
            headers: ownHeaders,
          });
          expect(response.status).toBe(200);
          expect(await response.json()).toMatchObject({
            status,
            verified: false,
            receiptEligible: false,
            retryEligible: status === 'FAILED' || status === 'CANCELLED',
            reservationExpired: status === 'EXPIRED',
          });
          expect(
            (await fetch(receiptPath(attempt.id), { headers: ownHeaders }))
              .status,
          ).toBe(409);
        }
        const initialCount = await db.payment.count();
        expect((await fetch(receiptPath(cleanSuccess.id))).status).toBe(401);
        expect(
          (await fetch(receiptPath(cleanSuccess.id), { headers: unrelated }))
            .status,
        ).toBe(404);
        expect(
          (await fetch(receiptPath(cleanSuccess.id), { headers: farmer }))
            .status,
        ).toBe(403);
        expect(
          (await fetch(receiptPath(cleanSuccess.id), { headers: inactive }))
            .status,
        ).toBe(403);
        const unresolved = await db.payment.findFirstOrThrow({
          where: { status: 'UNKNOWN', investment: { investorId: investor } },
        });
        expect(
          (await fetch(receiptPath(unresolved.id), { headers: ownHeaders }))
            .status,
        ).toBe(409);
        const evidence = process.env.HASAEL_IE01_EVIDENCE_DIR;
        let disposition: string | null = null;
        for (const lang of ['en', 'ar']) {
          const response = await fetch(receiptPath(cleanSuccess.id, lang), {
            headers: ownHeaders,
          });
          expect(response.status).toBe(200);
          expect(response.headers.get('content-type')).toContain(
            'application/pdf',
          );
          expect(response.headers.get('cache-control')).toBe('no-store');
          expect(response.headers.get('content-disposition')).toContain(
            `HASAEL-TEST-${cleanSuccess.id}.pdf`,
          );
          if (disposition)
            expect(response.headers.get('content-disposition')).toBe(
              disposition,
            );
          disposition = response.headers.get('content-disposition');
          const pdf = Buffer.from(await response.arrayBuffer());
          expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
          if (evidence) {
            mkdirSync(evidence, { recursive: true });
            writeFileSync(join(evidence, `receipt-${lang}.pdf`), pdf);
          }
        }
        const adminReceipt = await fetch(receiptPath(cleanSuccess.id), {
          headers: adminHeaders,
        });
        expect(adminReceipt.status).toBe(200);
        expect(adminReceipt.headers.get('content-disposition')).toBe(
          disposition,
        );
        expect(await db.payment.count()).toBe(initialCount);
        expect(
          (await fetch(endpoint + '/payments/me', { headers: farmer })).status,
        ).toBe(403);
        expect(
          (
            await fetch(endpoint + '/payments/me/' + succeeded.id, {
              headers: farmer,
            })
          ).status,
        ).toBe(403);
        expect(
          (await fetch(endpoint + '/payments/admin', { headers: farmer }))
            .status,
        ).toBe(403);
        expect(
          (
            await fetch(endpoint + '/payments/admin', {
              headers: await account('ADMIN', 'INVESTOR'),
            })
          ).status,
        ).toBe(403);
        expect(
          (
            await fetch(endpoint + '/payments/admin', {
              headers: await account('INVESTOR', 'INVESTOR'),
            })
          ).status,
        ).toBe(403);
        expect(
          (
            await fetch(endpoint + '/payments/admin', {
              headers: await account('ADMIN', 'ADMIN'),
            })
          ).status,
        ).toBe(200);
        expect(
          (
            await fetch(endpoint + '/payments/investments/' + randomUUID(), {
              method: 'POST',
            })
          ).status,
        ).toBe(401);
        expect(
          (
            await fetch(endpoint + '/payments/me', {
              headers: await account('INVESTOR', 'INVESTOR'),
            })
          ).status,
        ).toBe(200);
      } finally {
        await app.close();
      }
    });
  },
);
