import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  galleryOrder,
  gallerySelect,
  publicGallery,
} from '../farms/farm-image-gallery.js';
import { paymentRetryInfo } from './payment-retry.js';
import { isUnresolvedPayment } from './payment-state.js';

const resultSelect = {
  id: true,
  amountMinor: true,
  currency: true,
  provider: true,
  status: true,
  transactionId: true,
  verifiedAt: true,
  createdAt: true,
  reconciliation: true,
  providerOrderId: true,
  history: true,
  investment: {
    select: {
      id: true,
      status: true,
      units: true,
      unitPriceSnapshot: true,
      reservedUntil: true,
      paidAt: true,
      investor: { select: { fullName: true } },
      payments: {
        select: { status: true, providerOrderId: true, reconciliation: true },
      },
      opportunity: {
        select: {
          title: true,
          currency: true,
          status: true,
          startDate: true,
          endDate: true,
          farm: {
            select: {
              name: true,
              city: true,
              country: true,
              photos: { select: gallerySelect, orderBy: [...galleryOrder] },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.PaymentSelect;

type ResultRecord = Prisma.PaymentGetPayload<{ select: typeof resultSelect }>;

function verifiedPayment(payment: ResultRecord) {
  return (
    payment.status === 'SUCCEEDED' &&
    payment.provider === 'PAYMOB' &&
    payment.currency === 'EGP' &&
    payment.amountMinor > 0n &&
    !!payment.verifiedAt &&
    !!payment.transactionId
  );
}

function present(payment: ResultRecord) {
  const { investment } = payment;
  const { opportunity } = investment;
  const { farm } = opportunity;
  const verified = verifiedPayment(payment);
  const now = new Date();
  const retry = paymentRetryInfo(payment, investment, now);
  const gallery = publicGallery(farm.photos);
  const expired =
    investment.status === 'EXPIRED' ||
    (investment.status === 'PENDING_PAYMENT' &&
      !!investment.reservedUntil &&
      investment.reservedUntil <= now);
  return {
    id: payment.id,
    amountMinor: payment.amountMinor.toString(),
    currency: payment.currency,
    provider: payment.provider,
    method: 'CARD',
    testMode: true,
    status: payment.status,
    transactionId: verified ? payment.transactionId : null,
    verifiedAt: verified ? payment.verifiedAt : null,
    verified,
    receiptEligible: verified,
    reconciliationRequired: !!payment.reconciliation,
    unresolved: isUnresolvedPayment(payment),
    reservationExpired: expired,
    declined:
      Array.isArray(payment.history) &&
      payment.history.some(
        (event) =>
          event &&
          typeof event === 'object' &&
          !Array.isArray(event) &&
          event.status === 'FAILED',
      ),
    ...retry,
    investment: {
      id: investment.id,
      status: investment.status,
      units: investment.units,
      unitPrice: investment.unitPriceSnapshot.toFixed(2),
      reservedUntil: investment.reservedUntil,
      paidAt: investment.paidAt,
      title: opportunity.title,
      startDate: opportunity.startDate,
      endDate: opportunity.endDate,
      farm: {
        name: farm.name,
        city: farm.city,
        country: farm.country,
        coverImageUrl: gallery.coverImageUrl ?? gallery.gallery[0]?.url ?? null,
      },
    },
  };
}

export type PaymentResult = ReturnType<typeof present>;
export type ReceiptData = PaymentResult & {
  investorName: string;
  receiptReference: string;
};

@Injectable()
export class PaymentResultService {
  constructor(private readonly prisma: PrismaService) {}

  private async read(id: string, userId: string, admin = false) {
    const payment = await this.prisma.payment.findFirst({
      where: { id, ...(!admin ? { investment: { investorId: userId } } : {}) },
      select: resultSelect,
    });
    if (!payment) throw new NotFoundException('Payment not found');
    return payment;
  }

  async result(userId: string, id: string): Promise<PaymentResult> {
    return present(await this.read(id, userId));
  }

  async receipt(
    userId: string,
    id: string,
    admin: boolean,
  ): Promise<ReceiptData> {
    const payment = await this.read(id, userId, admin);
    if (!verifiedPayment(payment))
      throw new ConflictException('A verified successful payment is required');
    return {
      ...present(payment),
      investorName: payment.investment.investor.fullName,
      receiptReference: `HASAEL-TEST-${payment.id}`,
    };
  }
}
