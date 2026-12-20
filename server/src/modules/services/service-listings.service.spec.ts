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
} from '../../generated/prisma/enums.js';
import { ServiceListingsService } from './service-listings.service.js';

const decimal = (value: string) => new Prisma.Decimal(value);

const storedListing = (overrides: Record<string, unknown> = {}) => ({
  id: 'listing-1',
  providerId: 'provider-1',
  title: 'Irrigation service',
  description: 'Drip irrigation installation',
  category: ServiceListingCategory.IRRIGATION,
  pricingModel: ServicePricingModel.PER_HECTARE,
  price: decimal('100.00'),
  currency: 'EGP',
  coverageAreas: ['CAIRO'],
  status: ServiceListingStatus.DRAFT,
  reviewedById: null,
  reviewedAt: null,
  rejectionReason: null,
  publishedAt: null,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  provider: { id: 'provider-1', fullName: 'Provider One' },
  ...overrides,
});

describe('ServiceListingsService', () => {
  const db = {
    serviceListing: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
  };

  const userRoles = { hasRole: vi.fn() };
  const profiles = { getCompletion: vi.fn() };

  const providerProfileComplete = () =>
    profiles.getCompletion.mockResolvedValue({
      role: 'SERVICE_PROVIDER',
      isCompleted: true,
      missingFields: [],
    });

  let service: ServiceListingsService;

  beforeEach(() => {
    vi.resetAllMocks();
    userRoles.hasRole.mockResolvedValue(false);
    db.serviceListing.updateMany.mockResolvedValue({ count: 1 });
    service = new ServiceListingsService(
      db as never,
      userRoles as never,
      profiles as never,
    );
  });

  describe('create', () => {
    it('creates a draft owned by the caller', async () => {
      db.serviceListing.create.mockResolvedValue(storedListing());

      const result = await service.create('provider-1', {
        title: 'Irrigation',
      });

      expect(db.serviceListing.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            title: 'Irrigation',
            providerId: 'provider-1',
            status: ServiceListingStatus.DRAFT,
          }),
        }),
      );
      expect(result.status).toBe(ServiceListingStatus.DRAFT);
    });

    it('saves an incomplete draft', async () => {
      db.serviceListing.create.mockResolvedValue(
        storedListing({
          category: null,
          pricingModel: null,
          price: null,
          coverageAreas: [],
        }),
      );

      await service.create('provider-1', { title: 'Irrigation' });

      const arg = db.serviceListing.create.mock.calls[0][0] as {
        data: Record<string, unknown>;
      };
      expect(arg.data).not.toHaveProperty('category');
      expect(arg.data).not.toHaveProperty('price');
      expect(arg.data).not.toHaveProperty('coverageAreas');
    });

    it('does not expose provider contact details', async () => {
      db.serviceListing.create.mockResolvedValue(storedListing());

      const result = await service.create('provider-1', {
        title: 'Irrigation',
      });

      expect(result.provider).toEqual({
        id: 'provider-1',
        fullName: 'Provider One',
      });
      expect(result.provider).not.toHaveProperty('phone');
      expect(result.provider).not.toHaveProperty('email');
    });
  });

  describe('submit', () => {
    it('requires a completed provider profile', async () => {
      db.serviceListing.findUnique.mockResolvedValue(storedListing());
      profiles.getCompletion.mockResolvedValue({
        role: 'SERVICE_PROVIDER',
        isCompleted: false,
        missingFields: ['businessName'],
      });

      await expect(service.submit('provider-1', 'listing-1')).rejects.toThrow(
        ForbiddenException,
      );
      expect(db.serviceListing.updateMany).not.toHaveBeenCalled();
    });

    it('rejects an incomplete draft with a clear 400', async () => {
      db.serviceListing.findUnique.mockResolvedValue(
        storedListing({ category: null, coverageAreas: [] }),
      );
      providerProfileComplete();

      await expect(service.submit('provider-1', 'listing-1')).rejects.toThrow(
        BadRequestException,
      );
      expect(db.serviceListing.updateMany).not.toHaveBeenCalled();
    });

    it('requires a price unless the pricing model is QUOTE', async () => {
      providerProfileComplete();
      db.serviceListing.findUnique.mockResolvedValue(
        storedListing({ pricingModel: ServicePricingModel.FIXED, price: null }),
      );

      await expect(service.submit('provider-1', 'listing-1')).rejects.toThrow(
        BadRequestException,
      );
      expect(db.serviceListing.updateMany).not.toHaveBeenCalled();

      db.serviceListing.findUnique
        .mockResolvedValueOnce(
          storedListing({
            pricingModel: ServicePricingModel.QUOTE,
            price: null,
          }),
        )
        .mockResolvedValueOnce(
          storedListing({
            pricingModel: ServicePricingModel.QUOTE,
            price: null,
            status: ServiceListingStatus.PENDING_REVIEW,
          }),
        );

      const result = await service.submit('provider-1', 'listing-1');

      expect(result.status).toBe(ServiceListingStatus.PENDING_REVIEW);
    });

    it('moves a complete draft to PENDING_REVIEW and clears the rejection reason', async () => {
      db.serviceListing.findUnique
        .mockResolvedValueOnce(storedListing({ rejectionReason: 'Fix photos' }))
        .mockResolvedValueOnce(
          storedListing({ status: ServiceListingStatus.PENDING_REVIEW }),
        );
      providerProfileComplete();

      await service.submit('provider-1', 'listing-1');

      expect(db.serviceListing.updateMany).toHaveBeenCalledWith({
        where: { id: 'listing-1', status: ServiceListingStatus.DRAFT },
        data: {
          rejectionReason: null,
          status: ServiceListingStatus.PENDING_REVIEW,
        },
      });
    });

    it('returns 409 for an invalid transition', async () => {
      db.serviceListing.findUnique.mockResolvedValue(
        storedListing({ status: ServiceListingStatus.ARCHIVED }),
      );

      await expect(service.submit('provider-1', 'listing-1')).rejects.toThrow(
        ConflictException,
      );
      expect(profiles.getCompletion).not.toHaveBeenCalled();
    });

    it('returns 409 when the conditional update matches no row', async () => {
      db.serviceListing.findUnique.mockResolvedValue(storedListing());
      providerProfileComplete();
      db.serviceListing.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.submit('provider-1', 'listing-1')).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('review', () => {
    it('approve publishes the listing', async () => {
      db.serviceListing.findUnique
        .mockResolvedValueOnce(
          storedListing({ status: ServiceListingStatus.PENDING_REVIEW }),
        )
        .mockResolvedValueOnce(
          storedListing({
            status: ServiceListingStatus.ACTIVE,
            publishedAt: new Date(),
          }),
        );

      const result = await service.approve('admin-1', 'listing-1');

      expect(db.serviceListing.updateMany).toHaveBeenCalledWith({
        where: { id: 'listing-1', status: ServiceListingStatus.PENDING_REVIEW },
        data: expect.objectContaining({
          status: ServiceListingStatus.ACTIVE,
          reviewedById: 'admin-1',
          reviewedAt: expect.any(Date),
          publishedAt: expect.any(Date),
          rejectionReason: null,
        }),
      });
      expect(result.status).toBe(ServiceListingStatus.ACTIVE);
    });

    it('reject returns the listing to DRAFT with a reason', async () => {
      db.serviceListing.findUnique
        .mockResolvedValueOnce(
          storedListing({ status: ServiceListingStatus.PENDING_REVIEW }),
        )
        .mockResolvedValueOnce(
          storedListing({
            status: ServiceListingStatus.DRAFT,
            rejectionReason: 'Missing photos',
          }),
        );

      const result = await service.reject('admin-1', 'listing-1', {
        rejectionReason: 'Missing photos',
      });

      expect(db.serviceListing.updateMany).toHaveBeenCalledWith({
        where: { id: 'listing-1', status: ServiceListingStatus.PENDING_REVIEW },
        data: expect.objectContaining({
          status: ServiceListingStatus.DRAFT,
          rejectionReason: 'Missing photos',
          publishedAt: null,
        }),
      });
      expect(result.status).toBe(ServiceListingStatus.DRAFT);
    });

    it('rejects approval of a listing that is not pending', async () => {
      db.serviceListing.findUnique.mockResolvedValue(
        storedListing({ status: ServiceListingStatus.DRAFT }),
      );

      await expect(service.approve('admin-1', 'listing-1')).rejects.toThrow(
        ConflictException,
      );
      expect(db.serviceListing.updateMany).not.toHaveBeenCalled();
    });

    it('rejects a listing that is not pending', async () => {
      db.serviceListing.findUnique.mockResolvedValue(
        storedListing({ status: ServiceListingStatus.ACTIVE }),
      );

      await expect(
        service.reject('admin-1', 'listing-1', { rejectionReason: 'No' }),
      ).rejects.toThrow(ConflictException);
      expect(db.serviceListing.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('provider lifecycle', () => {
    it('pauses an ACTIVE listing', async () => {
      db.serviceListing.findUnique
        .mockResolvedValueOnce(
          storedListing({ status: ServiceListingStatus.ACTIVE }),
        )
        .mockResolvedValueOnce(
          storedListing({ status: ServiceListingStatus.PAUSED }),
        );

      const result = await service.pause('provider-1', 'listing-1');

      expect(db.serviceListing.updateMany).toHaveBeenCalledWith({
        where: { id: 'listing-1', status: ServiceListingStatus.ACTIVE },
        data: { status: ServiceListingStatus.PAUSED },
      });
      expect(result.status).toBe(ServiceListingStatus.PAUSED);
    });

    it('re-activates a PAUSED listing', async () => {
      db.serviceListing.findUnique
        .mockResolvedValueOnce(
          storedListing({ status: ServiceListingStatus.PAUSED }),
        )
        .mockResolvedValueOnce(
          storedListing({ status: ServiceListingStatus.ACTIVE }),
        );

      const result = await service.activate('provider-1', 'listing-1');

      expect(db.serviceListing.updateMany).toHaveBeenCalledWith({
        where: { id: 'listing-1', status: ServiceListingStatus.PAUSED },
        data: { status: ServiceListingStatus.ACTIVE },
      });
      expect(result.status).toBe(ServiceListingStatus.ACTIVE);
    });

    it('archives an ACTIVE listing', async () => {
      db.serviceListing.findUnique
        .mockResolvedValueOnce(
          storedListing({ status: ServiceListingStatus.ACTIVE }),
        )
        .mockResolvedValueOnce(
          storedListing({ status: ServiceListingStatus.ARCHIVED }),
        );

      const result = await service.archive('provider-1', 'listing-1');

      expect(db.serviceListing.updateMany).toHaveBeenCalledWith({
        where: { id: 'listing-1', status: ServiceListingStatus.ACTIVE },
        data: { status: ServiceListingStatus.ARCHIVED },
      });
      expect(result.status).toBe(ServiceListingStatus.ARCHIVED);
    });

    it('cannot pause a DRAFT listing', async () => {
      db.serviceListing.findUnique.mockResolvedValue(storedListing());

      await expect(service.pause('provider-1', 'listing-1')).rejects.toThrow(
        ConflictException,
      );
      expect(db.serviceListing.updateMany).not.toHaveBeenCalled();
    });

    it('returns 409 when another caller already moved the listing', async () => {
      db.serviceListing.findUnique.mockResolvedValue(
        storedListing({ status: ServiceListingStatus.ACTIVE }),
      );
      db.serviceListing.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.pause('provider-1', 'listing-1')).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('update', () => {
    it('allows editing an ACTIVE listing', async () => {
      db.serviceListing.findUnique.mockResolvedValue(
        storedListing({ status: ServiceListingStatus.ACTIVE }),
      );
      db.serviceListing.update.mockResolvedValue(
        storedListing({
          status: ServiceListingStatus.ACTIVE,
          price: decimal('120.00'),
        }),
      );

      const result = await service.update('provider-1', 'listing-1', {
        price: '120.00',
      });

      expect(result.price).toBe('120.00');
      expect(db.serviceListing.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'listing-1' },
          data: { price: '120.00' },
        }),
      );
    });

    it('rejects clearing the coverage areas of an ACTIVE listing', async () => {
      db.serviceListing.findUnique.mockResolvedValue(
        storedListing({ status: ServiceListingStatus.ACTIVE }),
      );

      await expect(
        service.update('provider-1', 'listing-1', { coverageAreas: [] }),
      ).rejects.toThrow(BadRequestException);
      expect(db.serviceListing.update).not.toHaveBeenCalled();
    });

    it('rejects clearing the coverage areas of a PAUSED listing', async () => {
      db.serviceListing.findUnique.mockResolvedValue(
        storedListing({ status: ServiceListingStatus.PAUSED }),
      );

      await expect(
        service.update('provider-1', 'listing-1', { coverageAreas: [] }),
      ).rejects.toThrow(BadRequestException);
      expect(db.serviceListing.update).not.toHaveBeenCalled();
    });

    it('rejects switching a QUOTE listing to FIXED without a price', async () => {
      db.serviceListing.findUnique.mockResolvedValue(
        storedListing({
          status: ServiceListingStatus.ACTIVE,
          pricingModel: ServicePricingModel.QUOTE,
          price: null,
        }),
      );

      await expect(
        service.update('provider-1', 'listing-1', {
          pricingModel: ServicePricingModel.FIXED,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(db.serviceListing.update).not.toHaveBeenCalled();
    });

    it('still lets a DRAFT be edited freely', async () => {
      db.serviceListing.findUnique.mockResolvedValue(
        storedListing({ category: null, coverageAreas: [] }),
      );
      db.serviceListing.update.mockResolvedValue(
        storedListing({ title: 'New', category: null, coverageAreas: [] }),
      );

      await service.update('provider-1', 'listing-1', { title: 'New' });

      expect(db.serviceListing.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { title: 'New' } }),
      );
    });

    it('rejects editing an ARCHIVED listing', async () => {
      db.serviceListing.findUnique.mockResolvedValue(
        storedListing({ status: ServiceListingStatus.ARCHIVED }),
      );

      await expect(
        service.update('provider-1', 'listing-1', { title: 'New' }),
      ).rejects.toThrow(ConflictException);
      expect(db.serviceListing.update).not.toHaveBeenCalled();
    });

    it('rejects an empty update', async () => {
      db.serviceListing.findUnique.mockResolvedValue(storedListing());

      await expect(
        service.update('provider-1', 'listing-1', {}),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('ownership', () => {
    it("cannot update another provider's listing", async () => {
      db.serviceListing.findUnique.mockResolvedValue(
        storedListing({ providerId: 'provider-2' }),
      );

      await expect(
        service.update('provider-1', 'listing-1', { title: 'New' }),
      ).rejects.toThrow(ForbiddenException);
      expect(db.serviceListing.update).not.toHaveBeenCalled();
    });

    it("cannot archive another provider's listing", async () => {
      db.serviceListing.findUnique.mockResolvedValue(
        storedListing({ providerId: 'provider-2' }),
      );

      await expect(service.archive('provider-1', 'listing-1')).rejects.toThrow(
        ForbiddenException,
      );
      expect(db.serviceListing.updateMany).not.toHaveBeenCalled();
    });

    it("cannot pause another provider's listing", async () => {
      db.serviceListing.findUnique.mockResolvedValue(
        storedListing({
          providerId: 'provider-2',
          status: ServiceListingStatus.ACTIVE,
        }),
      );

      await expect(service.pause('provider-1', 'listing-1')).rejects.toThrow(
        ForbiddenException,
      );
      expect(db.serviceListing.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('visibility', () => {
    it('exposes only ACTIVE listings publicly', async () => {
      db.serviceListing.findMany.mockResolvedValue([]);
      db.serviceListing.count.mockResolvedValue(0);

      await service.findPublic({ page: 1, limit: 20 });

      expect(db.serviceListing.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: ServiceListingStatus.ACTIVE,
          }),
        }),
      );
    });

    it("scopes the provider's own list to their listings", async () => {
      db.serviceListing.findMany.mockResolvedValue([]);
      db.serviceListing.count.mockResolvedValue(0);

      await service.findMine('provider-1', { page: 1, limit: 20 });

      expect(db.serviceListing.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ providerId: 'provider-1' }),
        }),
      );
    });

    it("hides another provider's draft", async () => {
      db.serviceListing.findUnique.mockResolvedValue(storedListing());

      await expect(service.findOne('stranger-1', 'listing-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('lets the owner read their own draft', async () => {
      db.serviceListing.findUnique.mockResolvedValue(storedListing());

      const result = await service.findOne('provider-1', 'listing-1');

      expect(result.status).toBe(ServiceListingStatus.DRAFT);
    });

    it('lets an admin read a draft', async () => {
      db.serviceListing.findUnique.mockResolvedValue(storedListing());
      userRoles.hasRole.mockResolvedValue(true);

      const result = await service.findOne('admin-1', 'listing-1');

      expect(result.status).toBe(ServiceListingStatus.DRAFT);
    });
  });
});
