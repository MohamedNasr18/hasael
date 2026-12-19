import type {
  Payment,
  Investment,
  InvestmentOpportunity,
} from '../../generated/prisma/client.js';
import { isUnresolvedPayment } from './payment-state.js';

type RetryInvestment = Pick<Investment, 'status' | 'reservedUntil'> & {
  opportunity: Pick<InvestmentOpportunity, 'currency' | 'status'>;
  payments: Pick<Payment, 'status' | 'providerOrderId' | 'reconciliation'>[];
};

export function paymentRetryInfo(
  payment: Pick<Payment, 'status' | 'providerOrderId'>,
  investment: RetryInvestment,
  now = new Date(),
) {
  const limit = Number(process.env.PAYMOB_MAX_ATTEMPTS ?? 5);
  const remainingAttempts =
    Number.isInteger(limit) && limit >= 1 && limit <= 5
      ? Math.max(0, limit - investment.payments.length)
      : null;
  const retryEligible =
    ['FAILED', 'CANCELLED'].includes(payment.status) &&
    payment.providerOrderId === null &&
    investment.status === 'PENDING_PAYMENT' &&
    !!investment.reservedUntil &&
    investment.reservedUntil > now &&
    investment.opportunity.currency === 'EGP' &&
    ['OPEN', 'FULLY_SUBSCRIBED'].includes(investment.opportunity.status) &&
    remainingAttempts !== null &&
    remainingAttempts > 0 &&
    !investment.payments.some(
      (attempt) =>
        isUnresolvedPayment(attempt) ||
        attempt.status === 'SUCCEEDED' ||
        attempt.reconciliation,
    );
  return { retryEligible, remainingAttempts };
}
