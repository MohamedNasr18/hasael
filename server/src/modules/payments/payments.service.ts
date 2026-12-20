import {
  ConflictException,
  Logger,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { BackgroundWork } from '../../common/lifecycle/background-work.js';
import { describeError } from '../../common/utils/log-safety.js';
import { Prisma, type Payment } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';
import { InvestmentsService } from '../investments/investments.service.js';
import { PaymentProvider, IntentionRejected } from './paymob.provider.js';

import { isUnresolvedPayment } from './payment-state.js';
import { paymentRetryInfo } from './payment-retry.js';
function history(
  payment: Payment,
  status: string,
  detail?: string,
): Prisma.InputJsonValue {
  return [
    ...(Array.isArray(payment.history) ? payment.history : []),
    { status, at: new Date().toISOString(), ...(detail ? { detail } : {}) },
  ] as Prisma.InputJsonValue;
}
function response(payment: Payment, admin = false) {
  return {
    ...payment,
    reviewNote: admin ? payment.reviewNote : undefined,
    amountMinor: payment.amountMinor.toString(),
  };
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly investments: InvestmentsService,
    private readonly provider: PaymentProvider,
    @Optional() private readonly work?: BackgroundWork,
  ) {}

  @Interval(60_000)
  async markOverdue() {
    if (this.work) return this.work.run(() => this.runOverdueCheck());
    return this.runOverdueCheck();
  }

  private async runOverdueCheck() {
    try {
      const cutoff = new Date(Date.now() - 300_000);
      const candidates = await this.prisma.payment.findMany({
        where: {
          OR: [
            { status: { in: ['CREATED', 'PENDING', 'PROCESSING'] } },
            { status: 'FAILED', providerOrderId: { not: null } },
          ],
          investment: { reservedUntil: { lte: cutoff } },
        },
        select: { id: true, investment: { select: { opportunityId: true } } },
        take: 100,
      });
      for (const candidate of candidates) {
        await this.prisma.$transaction(async (tx) => {
          await this.investments.lockOpportunity(
            tx,
            candidate.investment.opportunityId,
          );
          const payment = await tx.payment.findUniqueOrThrow({
            where: { id: candidate.id },
            include: { investment: true },
          });
          if (
            !isUnresolvedPayment(payment) ||
            payment.status === 'UNKNOWN' ||
            !payment.investment.reservedUntil ||
            payment.investment.reservedUntil > cutoff
          )
            return;
          await tx.payment.update({
            where: { id: payment.id },
            data: {
              status: 'UNKNOWN',
              reconciliation:
                'Payment remained unresolved after processing grace period',
              history: history(payment, 'UNKNOWN'),
            },
          });
        });
      }
    } catch (error) {
      this.logger.error(
        `Payment overdue check failed: ${describeError(error)}`,
      );
    }
  }
  async initiate(userId: string, id: string) {
    const config = this.provider.config();
    const limit = Number(process.env.PAYMOB_MAX_ATTEMPTS ?? 5);
    if (!Number.isInteger(limit) || limit < 1 || limit > 5)
      throw new ServiceUnavailableException('Invalid payment configuration');
    const result = await this.prisma.$transaction(async (tx) => {
      const reference = await tx.investment.findFirst({
        where: { id, investorId: userId },
      });
      if (!reference) throw new NotFoundException();
      await this.investments.lockOpportunity(tx, reference.opportunityId);
      const investment = await tx.investment.findUniqueOrThrow({
        where: { id },
        include: { investor: true, opportunity: true },
      });
      const now = await this.investments.databaseNow(tx);
      const previous = await tx.payment.findMany({
        where: { investmentId: id },
        orderBy: { attempt: 'desc' },
      });
      const blocked = previous.find(
        (payment) =>
          isUnresolvedPayment(payment) ||
          payment.status === 'SUCCEEDED' ||
          payment.reconciliation,
      );
      if (blocked) return { payment: blocked };
      if (
        investment.status !== 'PENDING_PAYMENT' ||
        !investment.reservedUntil ||
        investment.reservedUntil <= now ||
        investment.opportunity.currency !== 'EGP' ||
        !['OPEN', 'FULLY_SUBSCRIBED'].includes(investment.opportunity.status) ||
        previous.length >= limit
      )
        throw new ConflictException({
          message: 'Reservation is no longer payable',
          code: 'PAYMENT_RESERVATION_UNAVAILABLE',
        });
      if (!investment.investor.phone || !investment.investor.email)
        throw new ConflictException({
          message: 'Complete your billing profile before paying',
          code: 'PAYMENT_BILLING_PROFILE_REQUIRED',
        });
      const amount = investment.amount.mul(100);
      if (
        !amount.isInteger() ||
        amount.lte(0) ||
        amount.gt(Number.MAX_SAFE_INTEGER)
      )
        throw new ConflictException('Invalid reservation amount');
      const payment = await tx.payment.create({
        data: {
          investmentId: id,
          amountMinor: BigInt(amount.toFixed(0)),
          integrationId: config.integrationId,
          attempt: previous.length + 1,
          history: [{ status: 'CREATED', at: now.toISOString() }],
        },
      });
      return {
        payment,
        input: {
          id: payment.id,
          amount: amount.toNumber(),
          expiration: Math.max(
            1,
            Math.floor(
              (investment.reservedUntil.getTime() - now.getTime()) / 1000,
            ),
          ),
          name: investment.investor.fullName,
          email: investment.investor.email,
          phone: investment.investor.phone,
        },
      };
    });
    if (!result.input) return response(result.payment);
    try {
      const checkout = await this.provider.create(result.input);
      const payment = await this.prisma.payment.update({
        where: { id: result.payment.id },
        data: {
          providerOrderId: checkout.orderId,
          providerIntentionId: checkout.intentionId,
          status: 'PENDING',
          history: history(result.payment, 'PENDING'),
        },
      });
      return { ...response(payment), checkoutUrl: checkout.checkoutUrl };
    } catch (error) {
      const rejected = error instanceof IntentionRejected;
      const status = rejected ? 'FAILED' : 'UNKNOWN';
      await this.prisma.payment.updateMany({
        where: { id: result.payment.id, status: 'CREATED' },
        data: {
          status,
          reconciliation: rejected
            ? null
            : 'Intention creation outcome unknown',
          history: history(result.payment, status),
        },
      });
      throw new ServiceUnavailableException(
        rejected
          ? 'Payment provider rejected the intention'
          : 'Payment outcome unknown; check transaction history',
      );
    }
  }

  async webhook(body: unknown, signature: string) {
    const transaction = this.provider.verify(body, signature);
    const order = String(transaction.order.id);
    const reference = await this.prisma.payment.findUnique({
      where: { providerOrderId: order },
      include: { investment: true },
    });
    if (!reference) throw new NotFoundException('Unknown payment order');
    return this.prisma.$transaction(async (tx) => {
      await this.investments.lockOpportunity(
        tx,
        reference.investment.opportunityId,
      );
      const payment = await tx.payment.findUniqueOrThrow({
        where: { id: reference.id },
        include: { investment: { include: { opportunity: true } } },
      });
      const now = await this.investments.databaseNow(tx);
      const transactionId = String(transaction.id);
      if (payment.integrationId !== transaction.integration_id)
        throw new ConflictException('Integration mismatch');
      // The signed transaction ID remains bound to one payment after another
      // card transaction replaces its current reference on the same checkout.
      const transactionLock = `paymob-transaction:${transactionId}`;
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${transactionLock}, 0))`;
      const existing = await tx.payment.findFirst({
        where: {
          id: { not: payment.id },
          OR: [
            { transactionId },
            { history: { array_contains: [{ detail: transactionId }] } },
            {
              history: {
                array_contains: [{ providerTransactionId: transactionId }],
              },
            },
          ],
        },
      });
      if (existing)
        throw new ConflictException('Transaction identity mismatch');
      const success =
        transaction.success &&
        !transaction.pending &&
        !transaction.error_occured &&
        transaction.is_standalone_payment &&
        !transaction.is_auth &&
        !transaction.is_refunded &&
        !transaction.is_voided &&
        !transaction.has_parent_transaction;
      const mismatch =
        transaction.currency !== payment.currency ||
        String(transaction.amount_cents) !== payment.amountMinor.toString();
      const refundOrVoid = transaction.is_refunded || transaction.is_voided;
      const eventStatus =
        mismatch || refundOrVoid
          ? 'UNKNOWN'
          : success
            ? 'SUCCEEDED'
            : transaction.pending
              ? 'PROCESSING'
              : transaction.success
                ? 'UNKNOWN'
                : 'FAILED';
      const detail = mismatch
        ? `${transactionId}: ${transaction.amount_cents} ${transaction.currency}`
        : refundOrVoid
          ? `${transactionId}: refund or void`
          : transactionId;
      const events = Array.isArray(payment.history) ? payment.history : [];
      const duplicate = events.some(
        (event) =>
          event &&
          typeof event === 'object' &&
          !Array.isArray(event) &&
          event.status === eventStatus &&
          event.detail === detail,
      );
      if (duplicate) return { received: true };
      const eventHistory = [
        ...events,
        {
          status: eventStatus,
          at: now.toISOString(),
          detail,
          providerTransactionId: transactionId,
          amountMinor: String(transaction.amount_cents),
          currency: transaction.currency,
        },
      ] as Prisma.InputJsonValue;
      const reconciliation = mismatch
        ? 'Verified amount or currency mismatch'
        : refundOrVoid
          ? 'Provider reported refund or void'
          : null;
      if (payment.status === 'SUCCEEDED') {
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            history: eventHistory,
            reconciliation:
              reconciliation ??
              (success && payment.transactionId !== transactionId
                ? 'Additional successful transaction'
                : payment.reconciliation),
          },
        });
        return { received: true };
      }
      // A decline is an individual card transaction outcome. Keep the hosted
      // intention unresolved because another card attempt may still succeed.
      const status: Payment['status'] =
        success && !mismatch
          ? 'SUCCEEDED'
          : eventStatus === 'UNKNOWN' || payment.status === 'UNKNOWN'
            ? 'UNKNOWN'
            : 'PROCESSING';
      let review = reconciliation ?? payment.reconciliation;
      if (status === 'UNKNOWN' && !review)
        review = 'Unsupported or unresolved transaction outcome';
      if (status === 'SUCCEEDED') {
        const inv = payment.investment;
        const eligible =
          inv.status === 'PENDING_PAYMENT' &&
          inv.reservedUntil &&
          now.getTime() <= inv.reservedUntil.getTime() + 300000 &&
          ['OPEN', 'FULLY_SUBSCRIBED'].includes(inv.opportunity.status);
        if (eligible) {
          await tx.investment.update({
            where: { id: inv.id },
            data: { status: 'CONFIRMED', paidAt: now },
          });
        } else
          review =
            inv.status === 'CONFIRMED'
              ? 'Additional successful transaction for confirmed investment'
              : 'Successful payment outside eligible reservation';
      }
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status,
          transactionId,
          verifiedAt: now,
          reconciliation: review,
          history: eventHistory,
        },
      });
      return { received: true };
    });
  }

  async list(
    userId: string | undefined,
    page: number,
    status?: string,
    review = false,
  ) {
    const where: Prisma.PaymentWhereInput = {
      ...(review ? { reconciliation: { not: null } } : {}),
      ...(userId ? { investment: { investorId: userId } } : {}),
      ...(status ? { status: status as Payment['status'] } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * 20,
        take: 20,
        include: {
          investment: {
            select: {
              investorId: true,
              opportunity: { select: { title: true } },
              status: true,
            },
          },
        },
      }),
      this.prisma.payment.count({ where }),
    ]);
    return {
      items: items.map((item) => ({
        ...response(item, !userId),
        investment: item.investment,
      })),
      total,
      page,
    };
  }

  async review(id: string, note: string, adminId: string) {
    const payment = await this.prisma.payment.findUnique({ where: { id } });
    if (!payment) throw new NotFoundException();
    const updated = response(
      await this.prisma.payment.update({
        where: { id },
        data: { reviewNote: note },
      }),
      true,
    );
    this.logger.log(`Payment ${id} review recorded by ${adminId}`);
    return updated;
  }

  async detail(userId: string, id: string) {
    const payment = await this.prisma.payment.findFirst({
      where: { id, investment: { investorId: userId } },
      include: {
        investment: { include: { opportunity: true, payments: true } },
      },
    });
    if (!payment) throw new NotFoundException();
    const { investment, ...record } = payment;
    const { retryEligible } = paymentRetryInfo(payment, investment);
    return {
      ...response(record),
      retryEligible,
      investment: {
        status: investment.status,
        opportunity: { title: investment.opportunity.title },
      },
    };
  }
}
