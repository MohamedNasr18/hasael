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
  // Decimal-like value, as returned by Prisma for DECIMAL columns.
  sizeInHectares: { valueOf: () => '12.5' },
  farmType: FarmType.CROPS,
  images: [],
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
        where: { deletedAt: null },
        include: expect.any(Object),
        orderBy: { createdAt: 'desc' },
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
            OR: [
              { name: { contains: 'green', mode: 'insensitive' } },
              { city: { contains: 'green', mode: 'insensitive' } },
              { country: { contains: 'green', mode: 'insensitive' } },
            ],
          },
        }),
      );
    });
  });

  describe('findOne', () => {
    it('returns a live farm', async () => {
      prisma.farm.findFirst.mockResolvedValue(storedFarm());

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
        where: { id: 'farm-1' },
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
        where: { id: 'farm-1' },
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
});
