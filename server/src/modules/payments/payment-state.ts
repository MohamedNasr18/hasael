import type { Prisma, Payment } from '../../generated/prisma/client.js';
import type { PaymentStatus } from '../../generated/prisma/enums.js';

export const unresolvedStatuses: PaymentStatus[] = [
  'CREATED',
  'PENDING',
  'PROCESSING',
  'UNKNOWN',
];

// Older versions marked a declined card transaction FAILED while its Paymob checkout remained usable.
export const unresolvedPaymentWhere: Prisma.PaymentWhereInput = {
  OR: [
    { status: { in: unresolvedStatuses } },
    { status: 'FAILED', providerOrderId: { not: null } },
  ],
};

export function isUnresolvedPayment(
  payment: Pick<Payment, 'status' | 'providerOrderId'>,
) {
  return (
    unresolvedStatuses.includes(payment.status) ||
    (payment.status === 'FAILED' && payment.providerOrderId !== null)
  );
}
