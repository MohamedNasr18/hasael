import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import {
  ServiceListingCategory,
  ServiceListingStatus,
  ServicePricingModel,
  ServiceRequestStatus,
} from '../../generated/prisma/enums.js';
import { ServiceRequestsService } from './service-requests.service.js';

const decimal = (value: string) => new Prisma.Decimal(value);

const storedRequest = (overrides: Record<string, unknown> = {}) => ({
  id: 'req-1',
  listingId: 'listing-1',
  farmId: 'farm-1',
  requesterId: 'owner-1',
  providerId: 'provider-1',
  message: 'Please irrigate 2 hectares',
  preferredStartDate: null,
  quantity: decimal('2.00'),
  priceSnapshot: decimal('100.00'),
  pricingModelSnapshot: ServicePricingModel.PER_HECTARE,
  estimatedTotal: decimal('200.00'),
  status: ServiceRequestStatus.REQUESTED,
  rejectionReason: null,
  respondedAt: null,
  completedAt: null,
  cancelledAt: null,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  listing: {
    id: 'listing-1',
    title: 'Irrigation service',
    category: ServiceListingCategory.IRRIGATION,
    pricingModel: ServicePricingModel.PER_HECTARE,
    price: decimal('100.00'),
    currency: 'EGP',
  },
  farm: { id: 'farm-1', name: 'Green Farm' },
  requester: {
    id: 'owner-1',
    fullName: 'Owner One',
    phone: '+201000000001',
    email: 'owner@example.test',
  },
  provider: {
    id: 'provider-1',
    fullName: 'Provider One',
    phone: '+201000000002',
    email: 'provider@example.test',
  },
  ...overrides,
});

describe('ServiceRequestsService', () => {
  const db = {
    serviceListing: { findUnique: vi.fn() },
    farm: { findFirst: vi.fn() },
    serviceRequest: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      updateMany: vi.fn(),
    },
  };

  const userRoles = { hasRole: vi.fn() };

  let service: ServiceRequestsService;

  beforeEach(() => {
    vi.resetAllMocks();
    userRoles.hasRole.mockResolvedValue(false);
    service = new ServiceRequestsService(db as never, userRoles as never);
  });

  describe('create', () => {
    beforeEach(() => {
      db.serviceListing.findUnique.mockResolvedValue({
        id: 'listing-1',
        providerId: 'provider-1',
        status: ServiceListingStatus.ACTIVE,
        pricingModel: ServicePricingModel.PER_HECTARE,
        price: decimal('100.00'),
      });
      db.farm.findFirst.mockResolvedValue({ id: 'farm-1', ownerId: 'owner-1' });
      db.serviceRequest.findFirst.mockResolvedValue(null);
    });

    it('snapshots the price and computes the estimate server-side', async () => {
      db.serviceRequest.create.mockResolvedValue(storedRequest());

      const result = await service.create('owner-1', 'listing-1', {
        farmId: 'farm-1',
        quantity: '2.00',
      });

      expect(result.priceSnapshot).toBe('100.00');
      expect(result.pricingModelSnapshot).toBe(ServicePricingModel.PER_HECTARE);
      expect(result.estimatedTotal).toBe('200.00');
      expect(db.serviceRequest.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            providerId: 'provider-1',
            priceSnapshot: decimal('100.00'),
            estimatedTotal: decimal('200.00'),
            status: ServiceRequestStatus.REQUESTED,
          }),
        }),
      );
    });

    it('omits the estimate for a QUOTE listing', async () => {
      db.serviceListing.findUnique.mockResolvedValue({
        id: 'listing-1',
        providerId: 'provider-1',
        status: ServiceListingStatus.ACTIVE,
        pricingModel: ServicePricingModel.QUOTE,
        price: null,
      });
      db.serviceRequest.create.mockResolvedValue(
        storedRequest({
          priceSnapshot: null,
          pricingModelSnapshot: ServicePricingModel.QUOTE,
          estimatedTotal: null,
        }),
      );

      const result = await service.create('owner-1', 'listing-1', {
        farmId: 'farm-1',
      });

      expect(result.estimatedTotal).toBeNull();
      expect(db.serviceRequest.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ estimatedTotal: null }),
        }),
      );
    });

    it('rejects requesting your own listing', async () => {
      db.serviceListing.findUnique.mockResolvedValue({
        id: 'listing-1',
        providerId: 'owner-1',
        status: ServiceListingStatus.ACTIVE,
        pricingModel: ServicePricingModel.FIXED,
        price: decimal('100.00'),
      });

      await expect(
        service.create('owner-1', 'listing-1', { farmId: 'farm-1' }),
      ).rejects.toThrow(ForbiddenException);
      expect(db.serviceRequest.create).not.toHaveBeenCalled();
    });

    it('rejects a listing that is not ACTIVE', async () => {
      db.serviceListing.findUnique.mockResolvedValue({
        id: 'listing-1',
        providerId: 'provider-1',
        status: ServiceListingStatus.DRAFT,
        pricingModel: ServicePricingModel.FIXED,
        price: decimal('100.00'),
      });

      await expect(
        service.create('owner-1', 'listing-1', { farmId: 'farm-1' }),
      ).rejects.toThrow('This service listing is not accepting requests');
      expect(db.serviceRequest.create).not.toHaveBeenCalled();
    });

    it('reports a missing pricing model separately from an inactive listing', async () => {
      db.serviceListing.findUnique.mockResolvedValue({
        id: 'listing-1',
        providerId: 'provider-1',
        status: ServiceListingStatus.ACTIVE,
        pricingModel: null,
        price: null,
      });

      await expect(
        service.create('owner-1', 'listing-1', { farmId: 'farm-1' }),
      ).rejects.toThrow('This service listing has no pricing model');
      expect(db.serviceRequest.create).not.toHaveBeenCalled();
    });

    it('rejects an estimate that rounds to zero', async () => {
      db.serviceListing.findUnique.mockResolvedValue({
        id: 'listing-1',
        providerId: 'provider-1',
        status: ServiceListingStatus.ACTIVE,
        pricingModel: ServicePricingModel.PER_HECTARE,
        price: decimal('0.01'),
      });

      await expect(
        service.create('owner-1', 'listing-1', {
          farmId: 'farm-1',
          quantity: '0.01',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(db.serviceRequest.create).not.toHaveBeenCalled();
    });

    it('rejects a farm the requester does not own', async () => {
      db.farm.findFirst.mockResolvedValue({ id: 'farm-1', ownerId: 'owner-2' });

      await expect(
        service.create('owner-1', 'listing-1', { farmId: 'farm-1' }),
      ).rejects.toThrow(ForbiddenException);
      expect(db.serviceRequest.create).not.toHaveBeenCalled();
    });

    it('rejects a farm that does not exist', async () => {
      db.farm.findFirst.mockResolvedValue(null);

      await expect(
        service.create('owner-1', 'listing-1', { farmId: 'farm-1' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('rejects a missing listing', async () => {
      db.serviceListing.findUnique.mockResolvedValue(null);

      await expect(
        service.create('owner-1', 'listing-1', { farmId: 'farm-1' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('rejects a duplicate active request', async () => {
      db.serviceRequest.findFirst.mockResolvedValue({ id: 'req-existing' });

      await expect(
        service.create('owner-1', 'listing-1', { farmId: 'farm-1' }),
      ).rejects.toThrow(ConflictException);
      expect(db.serviceRequest.create).not.toHaveBeenCalled();
    });

    it('maps a unique violation to a conflict', async () => {
      db.serviceRequest.create.mockRejectedValue({ code: 'P2002' });

      await expect(
        service.create('owner-1', 'listing-1', { farmId: 'farm-1' }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('transitions', () => {
    it('accepts a REQUESTED request', async () => {
      db.serviceRequest.findUnique
        .mockResolvedValueOnce(storedRequest())
        .mockResolvedValueOnce(
          storedRequest({
            status: ServiceRequestStatus.ACCEPTED,
            respondedAt: new Date(),
          }),
        );
      db.serviceRequest.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.accept('provider-1', 'req-1');

      expect(result.status).toBe(ServiceRequestStatus.ACCEPTED);
      expect(db.serviceRequest.updateMany).toHaveBeenCalledWith({
        where: { id: 'req-1', status: ServiceRequestStatus.REQUESTED },
        data: expect.objectContaining({
          status: ServiceRequestStatus.ACCEPTED,
          respondedAt: expect.any(Date),
        }),
      });
    });

    it('rejects a REQUESTED request with a reason', async () => {
      db.serviceRequest.findUnique
        .mockResolvedValueOnce(storedRequest())
        .mockResolvedValueOnce(
          storedRequest({
            status: ServiceRequestStatus.REJECTED,
            rejectionReason: 'Fully booked',
          }),
        );
      db.serviceRequest.updateMany.mockResolvedValue({ count: 1 });

      await service.reject('provider-1', 'req-1', {
        rejectionReason: 'Fully booked',
      });

      expect(db.serviceRequest.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: ServiceRequestStatus.REJECTED,
            rejectionReason: 'Fully booked',
          }),
        }),
      );
    });

    it('starts an ACCEPTED request', async () => {
      db.serviceRequest.findUnique
        .mockResolvedValueOnce(
          storedRequest({ status: ServiceRequestStatus.ACCEPTED }),
        )
        .mockResolvedValueOnce(
          storedRequest({ status: ServiceRequestStatus.IN_PROGRESS }),
        );
      db.serviceRequest.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.start('provider-1', 'req-1');

      expect(result.status).toBe(ServiceRequestStatus.IN_PROGRESS);
    });

    it('completes an IN_PROGRESS request', async () => {
      db.serviceRequest.findUnique
        .mockResolvedValueOnce(
          storedRequest({ status: ServiceRequestStatus.IN_PROGRESS }),
        )
        .mockResolvedValueOnce(
          storedRequest({
            status: ServiceRequestStatus.COMPLETED,
            completedAt: new Date(),
          }),
        );
      db.serviceRequest.updateMany.mockResolvedValue({ count: 1 });

      await service.complete('provider-1', 'req-1');

      expect(db.serviceRequest.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: ServiceRequestStatus.COMPLETED,
            completedAt: expect.any(Date),
          }),
        }),
      );
    });

    it('cancels a REQUESTED request', async () => {
      db.serviceRequest.findUnique
        .mockResolvedValueOnce(storedRequest())
        .mockResolvedValueOnce(
          storedRequest({
            status: ServiceRequestStatus.CANCELLED,
            cancelledAt: new Date(),
          }),
        );
      db.serviceRequest.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.cancel('owner-1', 'req-1');

      expect(result.status).toBe(ServiceRequestStatus.CANCELLED);
      expect(db.serviceRequest.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: ServiceRequestStatus.CANCELLED,
            cancelledAt: expect.any(Date),
          }),
        }),
      );
    });

    it('cannot accept a request that is no longer REQUESTED', async () => {
      db.serviceRequest.findUnique.mockResolvedValue(
        storedRequest({ status: ServiceRequestStatus.ACCEPTED }),
      );

      await expect(service.accept('provider-1', 'req-1')).rejects.toThrow(
        ConflictException,
      );
      expect(db.serviceRequest.updateMany).not.toHaveBeenCalled();
    });

    it('cannot cancel a request that is IN_PROGRESS', async () => {
      db.serviceRequest.findUnique.mockResolvedValue(
        storedRequest({ status: ServiceRequestStatus.IN_PROGRESS }),
      );

      await expect(service.cancel('owner-1', 'req-1')).rejects.toThrow(
        ConflictException,
      );
      expect(db.serviceRequest.updateMany).not.toHaveBeenCalled();
    });

    it('returns a conflict when the atomic update matches no rows', async () => {
      db.serviceRequest.findUnique.mockResolvedValue(storedRequest());
      db.serviceRequest.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.accept('provider-1', 'req-1')).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('price snapshot', () => {
    it('keeps the request price unchanged after the listing price is edited', async () => {
      db.serviceListing.findUnique.mockResolvedValue({
        id: 'listing-1',
        providerId: 'provider-1',
        status: ServiceListingStatus.ACTIVE,
        pricingModel: ServicePricingModel.PER_HECTARE,
        price: decimal('100.00'),
      });
      db.farm.findFirst.mockResolvedValue({ id: 'farm-1', ownerId: 'owner-1' });
      db.serviceRequest.findFirst.mockResolvedValue(null);
      db.serviceRequest.create.mockResolvedValue(storedRequest());

      const created = await service.create('owner-1', 'listing-1', {
        farmId: 'farm-1',
        quantity: '2.00',
      });
      expect(created.priceSnapshot).toBe('100.00');
      expect(created.estimatedTotal).toBe('200.00');

      db.serviceListing.findUnique.mockResolvedValue({
        id: 'listing-1',
        providerId: 'provider-1',
        status: ServiceListingStatus.ACTIVE,
        pricingModel: ServicePricingModel.PER_HECTARE,
        price: decimal('300.00'),
      });
      db.serviceRequest.findUnique.mockResolvedValue(storedRequest());

      const reread = await service.getOne('owner-1', 'req-1');

      expect(reread.priceSnapshot).toBe('100.00');
      expect(reread.estimatedTotal).toBe('200.00');
    });
  });

  describe('visibility', () => {
    it('hides a request from an unrelated user', async () => {
      db.serviceRequest.findUnique.mockResolvedValue(storedRequest());

      await expect(service.getOne('stranger-1', 'req-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('lets the requester read the request', async () => {
      db.serviceRequest.findUnique.mockResolvedValue(storedRequest());

      await expect(service.getOne('owner-1', 'req-1')).resolves.toBeDefined();
    });

    it('lets the provider read the request', async () => {
      db.serviceRequest.findUnique.mockResolvedValue(storedRequest());

      await expect(
        service.getOne('provider-1', 'req-1'),
      ).resolves.toBeDefined();
    });

    it('lets an admin read the request', async () => {
      db.serviceRequest.findUnique.mockResolvedValue(storedRequest());
      userRoles.hasRole.mockResolvedValue(true);

      await expect(service.getOne('admin-1', 'req-1')).resolves.toBeDefined();
    });

    it('shares contact details only after acceptance', async () => {
      db.serviceRequest.findUnique.mockResolvedValue(storedRequest());

      const pending = await service.getOne('owner-1', 'req-1');
      expect(pending.provider).not.toHaveProperty('phone');
      expect(pending.requester).not.toHaveProperty('email');

      db.serviceRequest.findUnique.mockResolvedValue(
        storedRequest({ status: ServiceRequestStatus.ACCEPTED }),
      );

      const accepted = await service.getOne('owner-1', 'req-1');
      expect(accepted.provider.phone).toBe('+201000000002');
      expect(accepted.requester.email).toBe('owner@example.test');
    });

    it('hides a request the caller does not own when cancelling', async () => {
      db.serviceRequest.findUnique.mockResolvedValue(
        storedRequest({ requesterId: 'owner-2' }),
      );

      await expect(service.cancel('owner-1', 'req-1')).rejects.toThrow(
        NotFoundException,
      );
      expect(db.serviceRequest.updateMany).not.toHaveBeenCalled();
    });

    it("hides another provider's request from provider actions", async () => {
      db.serviceRequest.findUnique.mockResolvedValue(
        storedRequest({ providerId: 'provider-2' }),
      );

      await expect(service.accept('provider-1', 'req-1')).rejects.toThrow(
        NotFoundException,
      );
      expect(db.serviceRequest.updateMany).not.toHaveBeenCalled();
    });

    it('scopes the requester list to their own requests', async () => {
      db.serviceRequest.findMany.mockResolvedValue([]);
      db.serviceRequest.count.mockResolvedValue(0);

      await service.listMine('owner-1', { page: 1, limit: 20 });

      expect(db.serviceRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ requesterId: 'owner-1' }),
        }),
      );
    });

    it('scopes the provider list to requests for their listings', async () => {
      db.serviceRequest.findMany.mockResolvedValue([]);
      db.serviceRequest.count.mockResolvedValue(0);

      await service.listReceived('provider-1', { page: 1, limit: 20 });

      expect(db.serviceRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ providerId: 'provider-1' }),
        }),
      );
    });
  });
});
