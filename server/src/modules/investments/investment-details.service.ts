import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import {
  galleryOrder,
  gallerySelect,
  publicGallery,
} from '../farms/farm-image-gallery.js';

const paymentSelect = {
  id: true,
  amountMinor: true,
  currency: true,
  provider: true,
  status: true,
  transactionId: true,
  verifiedAt: true,
  createdAt: true,
  reconciliation: true,
} satisfies Prisma.PaymentSelect;
type PaymentPreview = Prisma.PaymentGetPayload<{
  select: typeof paymentSelect;
}>;

function presentPayment(payment: PaymentPreview) {
  const verified =
    payment.status === 'SUCCEEDED' &&
    payment.provider === 'PAYMOB' &&
    payment.currency === 'EGP' &&
    payment.amountMinor > 0n &&
    !!payment.verifiedAt &&
    !!payment.transactionId;
  return {
    id: payment.id,
    status: payment.status,
    provider: payment.provider,
    method: payment.provider === 'PAYMOB' ? 'CARD' : null,
    amountMinor: payment.amountMinor.toString(),
    currency: payment.currency,
    createdAt: payment.createdAt,
    verifiedAt: verified ? payment.verifiedAt : null,
    transactionId: verified ? payment.transactionId : null,
    receiptEligible: verified,
    reconciliationRequired: !!payment.reconciliation,
  };
}

function preciseLocation(farm: {
  latitude: number | null;
  longitude: number | null;
  address: string | null;
}) {
  const { latitude, longitude, address } = farm;
  return {
    address,
    coordinates:
      latitude !== null &&
      longitude !== null &&
      Number.isFinite(latitude) &&
      Number.isFinite(longitude) &&
      Math.abs(latitude) <= 90 &&
      Math.abs(longitude) <= 180
        ? { latitude, longitude }
        : null,
  };
}

@Injectable()
export class InvestmentDetailsService {
  constructor(private readonly prisma: PrismaService) {}

  async getDetails(investorId: string, id: string) {
    const investment = await this.prisma.investment.findFirst({
      where: { id, investorId, status: 'CONFIRMED' },
      select: {
        id: true,
        status: true,
        amount: true,
        units: true,
        unitPriceSnapshot: true,
        createdAt: true,
        paidAt: true,
        opportunity: {
          select: {
            id: true,
            title: true,
            currency: true,
            startDate: true,
            endDate: true,
            status: true,
            publishedAt: true,
            reviewedAt: true,
            investmentDeadline: true,
            totalUnits: true,
            committedUnits: true,
            farm: {
              select: {
                name: true,
                description: true,
                city: true,
                country: true,
                address: true,
                latitude: true,
                longitude: true,
                deletedAt: true,
                photos: { select: gallerySelect, orderBy: [...galleryOrder] },
              },
            },
          },
        },
        payments: {
          select: paymentSelect,
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
      },
    });
    if (!investment)
      throw new NotFoundException('Confirmed investment not found');
    const { opportunity, payments, ...record } = investment;
    const { farm } = opportunity;
    const archived = farm.deletedAt !== null;
    const gallery = archived ? null : publicGallery(farm.photos);
    const paymentHistory = payments.map(presentPayment);
    // Paymob confirmation and the verified payment timestamp are written together.
    // Only the matching verified record represents the capital paid for this investment.
    const expectedMinor = record.amount.mul(100).toFixed(0);
    const payment =
      paymentHistory.find(
        (candidate) =>
          candidate.receiptEligible &&
          candidate.currency === opportunity.currency &&
          candidate.amountMinor === expectedMinor &&
          candidate.verifiedAt?.getTime() === record.paidAt?.getTime(),
      ) ?? null;
    const opportunityAvailable =
      !archived &&
      opportunity.status === 'OPEN' &&
      !!opportunity.publishedAt &&
      !!opportunity.reviewedAt &&
      opportunity.committedUnits < opportunity.totalUnits &&
      (!opportunity.investmentDeadline ||
        opportunity.investmentDeadline.getTime() >= Date.now());
    return {
      id: record.id,
      status: record.status,
      testMode: true,
      amount: record.amount.toFixed(2),
      units: record.units,
      unitPrice: record.unitPriceSnapshot.toFixed(2),
      currency: opportunity.currency,
      reservedAt: record.createdAt,
      confirmedAt: record.paidAt,
      opportunity: {
        id: opportunity.id,
        title: opportunity.title,
        startDate: opportunity.startDate,
        endDate: opportunity.endDate,
        available: opportunityAvailable,
      },
      farm: {
        name: archived ? null : farm.name,
        description: archived ? null : farm.description,
        city: archived ? null : farm.city,
        country: archived ? null : farm.country,
        coverImageUrl:
          gallery?.coverImageUrl ?? gallery?.gallery[0]?.url ?? null,
        location: archived
          ? { address: null, coordinates: null }
          : preciseLocation(farm),
      },
      payment,
      paymentHistory,
      reconciliationRequired:
        paymentHistory.some((candidate) => candidate.reconciliationRequired) ||
        paymentHistory.filter((candidate) => candidate.receiptEligible).length >
          1,
    };
  }
}
