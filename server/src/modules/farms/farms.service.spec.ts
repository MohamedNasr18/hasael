import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { FarmType, Role } from '../../generated/prisma/enums.js';
import { FarmsService } from './farms.service.js';

const owner = {
  id: 'owner-1',
  fullName: 'Farm Owner',
  avatarUrl: null,
};

const storedFarm = (overrides: Record<string, unknown> = {}) => ({
  id: 'farm-1',
  ownerId: 'owner-1',
  name: 'Green Farm',
  nameKey: 'green farm',
  description: null,
  country: 'Egypt',
  city: 'Cairo',
  address: null,
  sizeInHectares: { valueOf: () => '12.5' },
  farmType: FarmType.CROPS,
  images: [],
  published: false,
  deletedAt: null,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  owner,
  ...overrides,
});

describe('FarmsService', () => {
  const prisma = {
    farm: {
      create: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
    },
  };
  const userRoles = {
    hasRole: vi.fn(),
  };
  let service: FarmsService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new FarmsService(prisma as never, userRoles as never);
  });

  describe('create', () => {
    it('creates a farm owned by the authenticated user', async () => {
      prisma.farm.create.mockResolvedValue(storedFarm());

      await expect(
        service.create('owner-1', {
          name: 'Green Farm',
          farmType: FarmType.CROPS,
          city: 'Cairo',
          sizeInHectares: 12.5,
        }),
      ).resolves.toMatchObject({
        id: 'farm-1',
        ownerId: 'owner-1',
        sizeInHectares: 12.5,
        owner,
      });

      expect(prisma.farm.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          ownerId: 'owner-1',
          name: 'Green Farm',
          nameKey: 'green farm',
          farmType: FarmType.CROPS,
          city: 'Cairo',
          sizeInHectares: 12.5,
        }),
        include: expect.any(Object),
      });
    });

    it('normalises the name key and never exposes it', async () => {
      prisma.farm.create.mockResolvedValue(storedFarm());

      const result = await service.create('owner-1', {
        name: '  Green Farm  ',
        farmType: FarmType.CROPS,
      });

      expect(prisma.farm.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ nameKey: 'green farm' }),
        }),
      );
      expect(result).not.toHaveProperty('nameKey');
    });

    it('rejects a duplicate name with 409', async () => {
      prisma.farm.create.mockRejectedValue(
        Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }),
      );

      await expect(
        service.create('owner-1', {
          name: 'Green Farm',
          farmType: FarmType.CROPS,
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('keeps a farm private by default and publishes it on request', async () => {
      prisma.farm.create.mockResolvedValue(storedFarm());

      await service.create('owner-1', {
        name: 'Green Farm',
        farmType: FarmType.CROPS,
      });
      expect(prisma.farm.create.mock.calls[0][0].data.published).toBe(false);

      await service.create('owner-1', {
        name: 'Green Farm',
        farmType: FarmType.CROPS,
        published: true,
      });
      expect(prisma.farm.create.mock.calls[1][0].data.published).toBe(true);
    });
  });

  describe('findAll', () => {
    it('returns a paginated page of live farms', async () => {
      prisma.farm.findMany.mockResolvedValue([storedFarm()]);
      prisma.farm.count.mockResolvedValue(1);

      const result = await service.findAll({ page: 2, limit: 10 });

      expect(result).toEqual({
        items: [
          expect.objectContaining({ id: 'farm-1', sizeInHectares: 12.5 }),
        ],
        total: 1,
        page: 2,
        limit: 10,
      });
      expect(prisma.farm.findMany).toHaveBeenCalledWith({
        where: { deletedAt: null, published: true },
        include: expect.any(Object),
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 10,
        take: 10,
      });
    });

    it('filters by search text, farm type and owner', async () => {
      prisma.farm.findMany.mockResolvedValue([]);
      prisma.farm.count.mockResolvedValue(0);

      await service.findAll({
        page: 1,
        limit: 20,
        search: 'green',
        farmType: FarmType.MIXED,
        ownerId: 'owner-9',
      });

      expect(prisma.farm.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            deletedAt: null,
            farmType: FarmType.MIXED,
            ownerId: 'owner-9',
            published: true,
            OR: [
              { name: { contains: 'green', mode: 'insensitive' } },
              { city: { contains: 'green', mode: 'insensitive' } },
              { country: { contains: 'green', mode: 'insensitive' } },
            ],
          },
        }),
      );
    });

    it('includes drafts only when the owner lists their own farms', async () => {
      prisma.farm.findMany.mockResolvedValue([storedFarm()]);
      prisma.farm.count.mockResolvedValue(1);

      await service.findAll({ page: 1, limit: 20, ownerId: 'owner-1' }, 'owner-1');

      expect(prisma.farm.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { deletedAt: null, ownerId: 'owner-1' },
        }),
      );
    });
  });

  describe('findOne', () => {
    it('returns a live, published farm to any viewer', async () => {
      prisma.farm.findFirst.mockResolvedValue(storedFarm({ published: true }));

      await expect(service.findOne('farm-1')).resolves.toMatchObject({
        id: 'farm-1',
        sizeInHectares: 12.5,
      });
      expect(prisma.farm.findFirst).toHaveBeenCalledWith({
        where: { id: 'farm-1', deletedAt: null },
        include: expect.any(Object),
      });
    });

    it('throws 404 for a missing or soft-deleted farm', async () => {
      prisma.farm.findFirst.mockResolvedValue(null);

      await expect(service.findOne('farm-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('hides a draft from everyone but its owner', async () => {
      prisma.farm.findFirst.mockResolvedValue(storedFarm({ published: false }));

      await expect(
        service.findOne('farm-1', 'owner-1'),
      ).resolves.toMatchObject({ id: 'farm-1', published: false });
      await expect(service.findOne('farm-1', 'someone-else')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('update', () => {
    it('rejects an empty update', async () => {
      prisma.farm.findFirst.mockResolvedValue(storedFarm());

      await expect(service.update('owner-1', 'farm-1', {})).rejects.toThrow(
        BadRequestException,
      );
      expect(prisma.farm.update).not.toHaveBeenCalled();
    });

    it('lets the owner update their farm', async () => {
      prisma.farm.findFirst.mockResolvedValue(storedFarm());
      prisma.farm.update.mockResolvedValue(storedFarm({ name: 'New name' }));

      await expect(
        service.update('owner-1', 'farm-1', { name: 'New name' }),
      ).resolves.toMatchObject({ name: 'New name' });

      expect(prisma.farm.update).toHaveBeenCalledWith({
        where: { id: 'farm-1', deletedAt: null },
        data: { name: 'New name', nameKey: 'new name' },
        include: expect.any(Object),
      });
    });

    it('rejects renaming a farm to an existing name with 409', async () => {
      prisma.farm.findFirst.mockResolvedValue(storedFarm());
      prisma.farm.update.mockRejectedValue(
        Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }),
      );

      await expect(
        service.update('owner-1', 'farm-1', { name: 'Taken name' }),
      ).rejects.toThrow(ConflictException);
    });

    it('submits a draft by publishing it', async () => {
      prisma.farm.findFirst.mockResolvedValue(storedFarm({ published: false }));
      prisma.farm.update.mockResolvedValue(storedFarm({ published: true }));

      await expect(
        service.update('owner-1', 'farm-1', { published: true }),
      ).resolves.toMatchObject({ published: true });

      expect(prisma.farm.update).toHaveBeenCalledWith({
        where: { id: 'farm-1', deletedAt: null },
        data: { published: true },
        include: expect.any(Object),
      });
    });

    it('forbids a different farm owner and does not check admin unnecessarily', async () => {
      prisma.farm.findFirst.mockResolvedValue(
        storedFarm({ ownerId: 'owner-2' }),
      );
      userRoles.hasRole.mockResolvedValue(false);

      await expect(
        service.update('owner-1', 'farm-1', { name: 'Hijacked' }),
      ).rejects.toThrow(ForbiddenException);

      expect(userRoles.hasRole).toHaveBeenCalledWith('owner-1', Role.ADMIN);
      expect(prisma.farm.update).not.toHaveBeenCalled();
    });

    it('lets an ADMIN update a farm they do not own', async () => {
      prisma.farm.findFirst.mockResolvedValue(
        storedFarm({ ownerId: 'owner-2' }),
      );
      prisma.farm.update.mockResolvedValue(
        storedFarm({ ownerId: 'owner-2', name: 'Admin edit' }),
      );
      userRoles.hasRole.mockResolvedValue(true);

      await expect(
        service.update('admin-1', 'farm-1', { name: 'Admin edit' }),
      ).resolves.toMatchObject({ name: 'Admin edit' });

      expect(prisma.farm.update).toHaveBeenCalled();
    });

    it('lets an assigned ADMIN manage other farms only while acting as ADMIN', async () => {
      prisma.farm.findFirst.mockResolvedValue(
        storedFarm({ ownerId: 'owner-2' }),
      );
      prisma.farm.update.mockResolvedValue(storedFarm({ ownerId: 'owner-2' }));
      userRoles.hasRole.mockResolvedValue(true);

      await expect(
        service.update('admin-1', 'farm-1', { name: 'x' }, Role.FARM_OWNER),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.remove('admin-1', 'farm-1', Role.FARM_OWNER),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.farm.update).not.toHaveBeenCalled();

      await service.update('admin-1', 'farm-1', { name: 'x' }, Role.ADMIN);
      expect(prisma.farm.update).toHaveBeenCalledOnce();
    });

    it('throws 404 when the farm is missing or deleted', async () => {
      prisma.farm.findFirst.mockResolvedValue(null);

      await expect(
        service.update('owner-1', 'farm-1', { name: 'Name' }),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.farm.update).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('soft-deletes the owner farm', async () => {
      prisma.farm.findFirst.mockResolvedValue(storedFarm());
      prisma.farm.update.mockResolvedValue(storedFarm());

      await expect(service.remove('owner-1', 'farm-1')).resolves.toEqual({
        id: 'farm-1',
        message: 'Farm deleted successfully',
      });

      expect(prisma.farm.update).toHaveBeenCalledWith({
        where: { id: 'farm-1', deletedAt: null },
        data: { deletedAt: expect.any(Date), nameKey: null },
      });
    });

    it('forbids a different farm owner', async () => {
      prisma.farm.findFirst.mockResolvedValue(
        storedFarm({ ownerId: 'owner-2' }),
      );
      userRoles.hasRole.mockResolvedValue(false);

      await expect(service.remove('owner-1', 'farm-1')).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.farm.update).not.toHaveBeenCalled();
    });

    it('lets an ADMIN delete a farm they do not own', async () => {
      prisma.farm.findFirst.mockResolvedValue(
        storedFarm({ ownerId: 'owner-2' }),
      );
      prisma.farm.update.mockResolvedValue(storedFarm());
      userRoles.hasRole.mockResolvedValue(true);

      await expect(service.remove('admin-1', 'farm-1')).resolves.toMatchObject({
        id: 'farm-1',
      });
      expect(prisma.farm.update).toHaveBeenCalled();
    });
  });

  describe('Farm V2 fields', () => {
    const v2 = {
      status: 'Under cultivation',
      crops: 'Oranges',
      currency: 'EGP',
      estimatedValue: '5000000.00',
      landPrice: '4200000',
      annualOperatingCosts: '150000.50',
      annualRevenue: '600000',
    };
    const investment = {
      title: 'Round',
      landValue: '100',
      unitPrice: '10',
      totalUnits: 10,
      returnType: 'CASH' as const,
    };
    const stored = storedFarm({
      ...v2,
      latitude: 29.3,
      longitude: 30.8,
      published: true,
      photos: [],
      investmentOpportunities: [{ id: 'o-1', title: 'Round', status: 'DRAFT' }],
    });

    it('persists finance, location, crops and a nested DRAFT round on create', async () => {
      prisma.farm.create.mockResolvedValue(stored);
      userRoles.hasRole.mockResolvedValue(true);

      await expect(
        service.create('owner-1', {
          name: 'Green Farm',
          farmType: FarmType.CROPS,
          latitude: 29.3,
          longitude: 30.8,
          ...v2,
          investmentAvailable: true,
          investment,
        }),
      ).resolves.toMatchObject({
        ...v2,
        latitude: 29.3,
        longitude: 30.8,
        investmentOpportunities: [{ status: 'DRAFT' }],
      });

      const { data } = prisma.farm.create.mock.calls[0][0];
      expect(data).toMatchObject({ ...v2, latitude: 29.3, longitude: 30.8 });
      expect(data.investmentOpportunities.create).toMatchObject({
        ...investment,
        status: 'DRAFT',
        minUnitsPerInvestor: 1,
        currency: 'EGP',
      });
      expect(userRoles.hasRole).toHaveBeenCalledWith(
        'owner-1',
        Role.FARM_OWNER,
      );
    });

    it('creates no round when investment is not enabled', async () => {
      prisma.farm.create.mockResolvedValue(stored);
      await service.create('owner-1', {
        name: 'Green Farm',
        farmType: FarmType.CROPS,
        investmentAvailable: false,
      });
      expect(
        prisma.farm.create.mock.calls[0][0].data.investmentOpportunities,
      ).toBeUndefined();
    });

    it('rejects investment details without opting in, and rounds for non-owners', async () => {
      await expect(
        service.create('owner-1', {
          name: 'Green Farm',
          farmType: FarmType.CROPS,
          investment,
        }),
      ).rejects.toThrow(BadRequestException);

      userRoles.hasRole.mockResolvedValue(false);
      await expect(
        service.create('admin-1', {
          name: 'Green Farm',
          farmType: FarmType.CROPS,
          investmentAvailable: true,
          investment,
        }),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.farm.create).not.toHaveBeenCalled();
    });

    it('rejects an impossible unit split before writing', async () => {
      userRoles.hasRole.mockResolvedValue(true);
      await expect(
        service.create('owner-1', {
          name: 'Green Farm',
          farmType: FarmType.CROPS,
          investmentAvailable: true,
          investment: { ...investment, minUnitsPerInvestor: 11 },
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.farm.create).not.toHaveBeenCalled();
    });

    it('exposes private fields only to the owner', async () => {
      prisma.farm.findFirst.mockResolvedValue(stored);
      const own = await service.findOne('farm-1', 'owner-1');
      expect(own).toMatchObject({ ...v2, latitude: 29.3, photos: [] });

      const other = await service.findOne('farm-1', 'someone-else');
      for (const key of [
        ...Object.keys(v2),
        'latitude',
        'longitude',
        'photos',
        'investmentOpportunities',
      ])
        expect(other).not.toHaveProperty(key);
      expect(other).toMatchObject({ gallery: [], coverImageUrl: null });
    });

    it('updates finance fields and the coordinate pair', async () => {
      prisma.farm.findFirst.mockResolvedValue(storedFarm());
      prisma.farm.update.mockResolvedValue(stored);

      await service.update('owner-1', 'farm-1', {
        landPrice: '1.50',
        crops: 'Wheat',
        latitude: 1,
        longitude: 2,
      });
      expect(prisma.farm.update).toHaveBeenCalledWith({
        where: { id: 'farm-1', deletedAt: null },
        data: {
          landPrice: '1.50',
          crops: 'Wheat',
          latitude: 1,
          longitude: 2,
          // The first amount on a farm without one sets the only currency.
          currency: 'EGP',
        },
        include: expect.any(Object),
      });
    });
  });

  describe('clearing optional farm information', () => {
    const financed = storedFarm({
      description: 'Old',
      latitude: 29.3,
      longitude: 30.8,
      estimatedValue: '5000000',
      landPrice: '4200000',
      annualOperatingCosts: null,
      annualRevenue: null,
      currency: 'EGP',
    });

    it('clears description, one amount and the location with null', async () => {
      prisma.farm.findFirst.mockResolvedValue(financed);
      prisma.farm.update.mockResolvedValue(financed);

      await service.update('owner-1', 'farm-1', {
        description: null,
        landPrice: null,
        latitude: null,
        longitude: null,
      });
      // Another amount remains, so the currency is untouched.
      expect(prisma.farm.update).toHaveBeenCalledWith({
        where: { id: 'farm-1', deletedAt: null },
        data: {
          description: null,
          landPrice: null,
          latitude: null,
          longitude: null,
        },
        include: expect.any(Object),
      });
    });

    it('clears the currency together with the last amount', async () => {
      prisma.farm.findFirst.mockResolvedValue(financed);
      prisma.farm.update.mockResolvedValue(financed);

      await service.update('owner-1', 'farm-1', {
        estimatedValue: null,
        landPrice: null,
        currency: 'EGP',
      });
      expect(prisma.farm.update.mock.calls[0][0].data).toEqual({
        estimatedValue: null,
        landPrice: null,
        currency: null,
      });
    });

    it('leaves the currency alone for unrelated edits', async () => {
      prisma.farm.findFirst.mockResolvedValue(financed);
      prisma.farm.update.mockResolvedValue(financed);
      await service.update('owner-1', 'farm-1', { crops: 'Wheat' });
      expect(prisma.farm.update.mock.calls[0][0].data).toEqual({
        crops: 'Wheat',
      });
    });

    it('stores no currency for a farm created without amounts', async () => {
      prisma.farm.create.mockResolvedValue(storedFarm());
      await service.create('owner-1', {
        name: 'Green Farm',
        farmType: FarmType.CROPS,
        currency: 'EGP',
      });
      expect(prisma.farm.create.mock.calls[0][0].data.currency).toBeUndefined();
    });
  });
});
