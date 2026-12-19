import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import {
  InvestmentStatus,
  PayoutFrequency,
  ReturnBasis,
  ReturnType,
  Role,
  YieldUnit,
} from '../../generated/prisma/enums.js';
import { InvestmentOpportunitiesService } from './investment-opportunities.service.js';
import { UpdateInvestmentOpportunityDto } from './dto/update-investment-opportunity.dto.js';

const decimal = (value: string) => new Prisma.Decimal(value);

const farm = {
  id: 'farm-1',
  ownerId: 'owner-1',
  name: 'Green Farm',
  deletedAt: null,
};

const storedOpportunity = (overrides: Record<string, unknown> = {}) => ({
  id: 'opp-1',
  farmId: 'farm-1',
  title: 'Round 1',
  description: null,
  status: InvestmentStatus.DRAFT,
  currency: 'EGP',
  landValue: decimal('1000000.00'),
  valuationDate: null,
  totalUnits: 100,
  unitPrice: decimal('1000.00'),
  minUnitsPerInvestor: 1,
  maxUnitsPerInvestor: null,
  committedUnits: 0,
  minFundingTarget: null,
  returnType: ReturnType.CASH,
  returnBasis: ReturnBasis.PROFIT_SHARE,
  profitSharePercentage: decimal('20.00'),
  payoutFrequency: PayoutFrequency.AT_HARVEST,
  cropName: null,
  expectedYieldPerUnit: null,
  yieldUnit: null,
  harvestSeason: null,
  returnNotes: null,
  investmentDeadline: null,
  startDate: null,
  endDate: null,
  expectedHarvestDate: null,
  termsAndConditions: null,
  reviewedById: null,
  reviewedAt: null,
  rejectionReason: null,
  publishedAt: null,
  closedAt: null,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  farm,
  ...overrides,
});

const draftDto = {
  title: 'Round 1',
  landValue: '1000000.00',
  totalUnits: 100,
  unitPrice: '1000.00',
  returnType: ReturnType.CASH,
};

describe('InvestmentOpportunitiesService', () => {
  const prisma = {
    farm: {
      findFirst: vi.fn(),
    },
    investmentOpportunity: {
      create: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
  };
  const userRoles = {
    hasRole: vi.fn(),
  };
  let service: InvestmentOpportunitiesService;

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.farm.findFirst.mockResolvedValue(farm);
    userRoles.hasRole.mockResolvedValue(false);
    service = new InvestmentOpportunitiesService(
      prisma as never,
      userRoles as never,
    );
  });

  describe('create', () => {
    it('creates a DRAFT owned by the farm owner and returns derived values', async () => {
      prisma.investmentOpportunity.create.mockResolvedValue(
        storedOpportunity(),
      );

      const result = await service.create('owner-1', 'farm-1', draftDto);

      expect(result).toMatchObject({
        status: InvestmentStatus.DRAFT,
        landValue: '1000000.00',
        unitPrice: '1000.00',
        fundingTarget: '100000.00',
        minInvestmentAmount: '1000.00',
        availableUnits: 100,
      });
      expect(prisma.investmentOpportunity.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          farmId: 'farm-1',
          status: InvestmentStatus.DRAFT,
          currency: 'EGP',
          minUnitsPerInvestor: 1,
          totalUnits: 100,
          unitPrice: '1000.00',
        }),
        include: expect.any(Object),
      });
    });

    it('rejects a minimum unit split larger than the total', async () => {
      await expect(
        service.create('owner-1', 'farm-1', {
          ...draftDto,
          minUnitsPerInvestor: 200,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.investmentOpportunity.create).not.toHaveBeenCalled();
    });

    it('rejects creating on a farm owned by someone else', async () => {
      prisma.farm.findFirst.mockResolvedValue({
        ...farm,
        ownerId: 'owner-2',
      });

      await expect(
        service.create('owner-1', 'farm-1', draftDto),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.investmentOpportunity.create).not.toHaveBeenCalled();
    });

    it('rejects creating on a missing or deleted farm', async () => {
      prisma.farm.findFirst.mockResolvedValue(null);

      await expect(
        service.create('owner-1', 'farm-1', draftDto),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('findAllForFarm', () => {
    it('lets the owner list every status', async () => {
      prisma.investmentOpportunity.findMany.mockResolvedValue([
        storedOpportunity(),
      ]);
      prisma.investmentOpportunity.count.mockResolvedValue(1);

      const result = await service.findAllForFarm('owner-1', 'farm-1', {
        page: 1,
        limit: 20,
      });

      expect(result.total).toBe(1);
      expect(prisma.investmentOpportunity.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { farmId: 'farm-1' },
          skip: 0,
          take: 20,
        }),
      );
    });

    it('limits other users to public statuses', async () => {
      prisma.investmentOpportunity.findMany.mockResolvedValue([]);
      prisma.investmentOpportunity.count.mockResolvedValue(0);

      await service.findAllForFarm('user-2', 'farm-1', {
        page: 1,
        limit: 20,
      });

      expect(prisma.investmentOpportunity.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            farmId: 'farm-1',
            status: {
              in: [
                InvestmentStatus.OPEN,
                InvestmentStatus.FULLY_SUBSCRIBED,
                InvestmentStatus.CLOSED,
              ],
            },
          },
        }),
      );
    });

    it('lets an admin list every status', async () => {
      userRoles.hasRole.mockResolvedValue(true);
      prisma.investmentOpportunity.findMany.mockResolvedValue([]);
      prisma.investmentOpportunity.count.mockResolvedValue(0);

      await service.findAllForFarm('admin-1', 'farm-1', {
        page: 1,
        limit: 20,
      });

      expect(userRoles.hasRole).toHaveBeenCalledWith('admin-1', Role.ADMIN);
      expect(prisma.investmentOpportunity.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { farmId: 'farm-1' } }),
      );
    });
  });

  describe('findOne visibility', () => {
    it('shows an OPEN opportunity to any authenticated user', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({ status: InvestmentStatus.OPEN }),
      );

      await expect(service.findOne('user-2', 'opp-1')).resolves.toMatchObject({
        id: 'opp-1',
        status: InvestmentStatus.OPEN,
      });
      expect(userRoles.hasRole).not.toHaveBeenCalled();
    });

    it('hides DRAFT from non-owners and non-admins', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity(),
      );

      await expect(service.findOne('user-2', 'opp-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('shows DRAFT to the farm owner', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity(),
      );

      await expect(service.findOne('owner-1', 'opp-1')).resolves.toMatchObject({
        status: InvestmentStatus.DRAFT,
      });
    });

    it('shows DRAFT to an admin', async () => {
      userRoles.hasRole.mockResolvedValue(true);
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({ status: InvestmentStatus.PENDING_REVIEW }),
      );

      await expect(service.findOne('admin-1', 'opp-1')).resolves.toMatchObject({
        status: InvestmentStatus.PENDING_REVIEW,
      });
    });
  });

  describe('update', () => {
    it('allows a full edit while DRAFT', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity(),
      );
      prisma.investmentOpportunity.update.mockResolvedValue(
        storedOpportunity({ unitPrice: decimal('2000.00'), totalUnits: 200 }),
      );

      await service.update('owner-1', 'opp-1', {
        unitPrice: '2000.00',
        totalUnits: 200,
      });

      expect(prisma.investmentOpportunity.update).toHaveBeenCalledWith({
        where: { id: 'opp-1' },
        data: { unitPrice: '2000.00', totalUnits: 200 },
        include: expect.any(Object),
      });
    });

    it('allows only description and terms while OPEN', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({ status: InvestmentStatus.OPEN }),
      );
      prisma.investmentOpportunity.update.mockResolvedValue(
        storedOpportunity({
          status: InvestmentStatus.OPEN,
          description: 'Updated',
        }),
      );

      await service.update('owner-1', 'opp-1', { description: 'Updated' });

      expect(prisma.investmentOpportunity.update).toHaveBeenCalledWith({
        where: { id: 'opp-1' },
        data: { description: 'Updated' },
        include: expect.any(Object),
      });
    });

    it('rejects frozen fields while OPEN', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({ status: InvestmentStatus.OPEN }),
      );

      await expect(
        service.update('owner-1', 'opp-1', { unitPrice: '2000.00' }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.investmentOpportunity.update).not.toHaveBeenCalled();
    });

    it('freezes editing while under review', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({ status: InvestmentStatus.PENDING_REVIEW }),
      );

      await expect(
        service.update('owner-1', 'opp-1', { description: 'Updated' }),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects a unit split the database would refuse', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({ totalUnits: 10, minUnitsPerInvestor: 5 }),
      );

      await expect(
        service.update('owner-1', 'opp-1', { totalUnits: 4 }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.investmentOpportunity.update).not.toHaveBeenCalled();
    });

    it('rejects an empty update', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity(),
      );

      await expect(service.update('owner-1', 'opp-1', {})).rejects.toThrow(
        BadRequestException,
      );
      expect(prisma.investmentOpportunity.update).not.toHaveBeenCalled();
    });

    it('rejects editing an opportunity on another owner farm', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({
          farm: { ...farm, ownerId: 'owner-2' },
        }),
      );

      await expect(
        service.update('owner-1', 'opp-1', { title: 'Hijack' }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  // The cases above pass plain objects; HTTP requests arrive as transformed
  // DTO instances from the global ValidationPipe.
  describe('update with a DTO from the real ValidationPipe', () => {
    const pipe = new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    const body = (value: object) =>
      pipe.transform(value, {
        type: 'body',
        metatype: UpdateInvestmentOpportunityDto,
      }) as Promise<UpdateInvestmentOpportunityDto>;

    it('accepts an OPEN-round description edit', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({ status: InvestmentStatus.OPEN }),
      );
      prisma.investmentOpportunity.update.mockResolvedValue(
        storedOpportunity({ status: InvestmentStatus.OPEN }),
      );

      await service.update(
        'owner-1',
        'opp-1',
        await body({ description: 'Updated', termsAndConditions: 'Terms' }),
      );

      expect(prisma.investmentOpportunity.update).toHaveBeenCalledWith({
        where: { id: 'opp-1' },
        data: { description: 'Updated', termsAndConditions: 'Terms' },
        include: expect.any(Object),
      });
    });

    it('still rejects frozen fields while OPEN', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({ status: InvestmentStatus.OPEN }),
      );

      await expect(
        service.update(
          'owner-1',
          'opp-1',
          await body({ description: 'Updated', unitPrice: '2000.00' }),
        ),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.investmentOpportunity.update).not.toHaveBeenCalled();
    });

    it('rejects an empty body', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity(),
      );

      await expect(
        service.update('owner-1', 'opp-1', await body({})),
      ).rejects.toThrow('No valid fields provided to update');
      expect(prisma.investmentOpportunity.update).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('deletes an unused DRAFT', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity(),
      );

      await expect(service.remove('owner-1', 'opp-1')).resolves.toEqual({
        id: 'opp-1',
        message: 'Investment opportunity deleted successfully',
      });
      expect(prisma.investmentOpportunity.delete).toHaveBeenCalledWith({
        where: { id: 'opp-1' },
      });
    });

    it('refuses to delete anything that is not DRAFT', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({ status: InvestmentStatus.OPEN }),
      );

      await expect(service.remove('owner-1', 'opp-1')).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.investmentOpportunity.delete).not.toHaveBeenCalled();
    });

    it('refuses to delete a DRAFT with commitments', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({ committedUnits: 10 }),
      );

      await expect(service.remove('owner-1', 'opp-1')).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('submit validation', () => {
    const submit = () => service.submit('owner-1', 'opp-1');

    it('rejects a CASH draft missing return terms', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({
          returnBasis: null,
          payoutFrequency: null,
          profitSharePercentage: null,
        }),
      );

      await expect(submit()).rejects.toThrow(
        /Missing required fields: returnBasis, payoutFrequency, profitSharePercentage/,
      );
      expect(prisma.investmentOpportunity.update).not.toHaveBeenCalled();
    });

    it('rejects a CROPS draft missing crop terms', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({
          returnType: ReturnType.CROPS,
          cropName: null,
          expectedYieldPerUnit: null,
          yieldUnit: null,
        }),
      );

      await expect(submit()).rejects.toThrow(
        /Missing required fields: cropName, expectedYieldPerUnit, yieldUnit/,
      );
    });

    it('requires both return groups for MIXED', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({
          returnType: ReturnType.MIXED,
          returnBasis: null,
          payoutFrequency: null,
          profitSharePercentage: null,
          cropName: null,
          expectedYieldPerUnit: null,
          yieldUnit: null,
        }),
      );

      await expect(submit()).rejects.toThrow(
        /returnBasis, payoutFrequency, profitSharePercentage, cropName, expectedYieldPerUnit, yieldUnit/,
      );
    });

    it('accepts a complete CASH draft', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity(),
      );
      prisma.investmentOpportunity.update.mockResolvedValue(
        storedOpportunity({ status: InvestmentStatus.PENDING_REVIEW }),
      );

      await expect(submit()).resolves.toMatchObject({
        status: InvestmentStatus.PENDING_REVIEW,
      });
      expect(prisma.investmentOpportunity.update).toHaveBeenCalledWith({
        where: { id: 'opp-1' },
        data: { status: InvestmentStatus.PENDING_REVIEW },
        include: expect.any(Object),
      });
    });

    it('enforces investmentDeadline <= startDate', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({
          investmentDeadline: new Date('2026-03-01'),
          startDate: new Date('2026-02-01'),
        }),
      );

      await expect(submit()).rejects.toThrow(
        /investmentDeadline must be on or before startDate/,
      );
    });

    it('enforces startDate < endDate', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({
          startDate: new Date('2026-03-01'),
          endDate: new Date('2026-03-01'),
        }),
      );

      await expect(submit()).rejects.toThrow(
        /startDate must be before endDate/,
      );
    });

    it('enforces maxUnitsPerInvestor bounds', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({ maxUnitsPerInvestor: 0 }),
      );
      await expect(submit()).rejects.toThrow(
        /maxUnitsPerInvestor must be at least minUnitsPerInvestor/,
      );

      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({ maxUnitsPerInvestor: 101 }),
      );
      await expect(submit()).rejects.toThrow(
        /maxUnitsPerInvestor cannot exceed totalUnits/,
      );
    });

    it('rejects submitting from a non-DRAFT status', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({ status: InvestmentStatus.OPEN }),
      );

      await expect(submit()).rejects.toThrow(ConflictException);
    });
  });

  describe('review', () => {
    it('approves a pending round as an admin', async () => {
      prisma.investmentOpportunity.findFirst
        .mockResolvedValueOnce(
          storedOpportunity({ status: InvestmentStatus.PENDING_REVIEW }),
        )
        .mockResolvedValueOnce(null);
      prisma.investmentOpportunity.update.mockResolvedValue(
        storedOpportunity({ status: InvestmentStatus.OPEN }),
      );

      await expect(service.approve('admin-1', 'opp-1')).resolves.toMatchObject({
        status: InvestmentStatus.OPEN,
      });

      expect(prisma.investmentOpportunity.update).toHaveBeenCalledWith({
        where: { id: 'opp-1' },
        data: {
          status: InvestmentStatus.OPEN,
          reviewedById: 'admin-1',
          reviewedAt: expect.any(Date),
          rejectionReason: null,
          publishedAt: expect.any(Date),
        },
        include: expect.any(Object),
      });
    });

    it('rejects approving a round that is not pending', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity(),
      );

      await expect(service.approve('admin-1', 'opp-1')).rejects.toThrow(
        ConflictException,
      );
    });

    it('rejects a second OPEN round on the same farm', async () => {
      prisma.investmentOpportunity.findFirst
        .mockResolvedValueOnce(
          storedOpportunity({ status: InvestmentStatus.PENDING_REVIEW }),
        )
        .mockResolvedValueOnce({ id: 'opp-2' });

      await expect(service.approve('admin-1', 'opp-1')).rejects.toThrow(
        /already has an open investment opportunity/,
      );
    });

    it('maps the partial unique index violation to a conflict', async () => {
      prisma.investmentOpportunity.findFirst
        .mockResolvedValueOnce(
          storedOpportunity({ status: InvestmentStatus.PENDING_REVIEW }),
        )
        .mockResolvedValueOnce(null);
      prisma.investmentOpportunity.update.mockRejectedValue(
        Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }),
      );

      await expect(service.approve('admin-1', 'opp-1')).rejects.toThrow(
        ConflictException,
      );
    });

    it('rejects a pending round back to DRAFT with a reason', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({ status: InvestmentStatus.PENDING_REVIEW }),
      );
      prisma.investmentOpportunity.update.mockResolvedValue(
        storedOpportunity({ status: InvestmentStatus.DRAFT }),
      );

      await service.reject('admin-1', 'opp-1', {
        rejectionReason: 'Units are not defined clearly',
      });

      expect(prisma.investmentOpportunity.update).toHaveBeenCalledWith({
        where: { id: 'opp-1' },
        data: {
          status: InvestmentStatus.DRAFT,
          reviewedById: 'admin-1',
          reviewedAt: expect.any(Date),
          rejectionReason: 'Units are not defined clearly',
          publishedAt: null,
        },
        include: expect.any(Object),
      });
    });

    it('rejects rejecting a round that is not pending', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity(),
      );

      await expect(
        service.reject('admin-1', 'opp-1', { rejectionReason: 'No' }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('close and cancel', () => {
    it('lets the owner close an OPEN round', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({ status: InvestmentStatus.OPEN }),
      );
      prisma.investmentOpportunity.update.mockResolvedValue(
        storedOpportunity({ status: InvestmentStatus.CLOSED }),
      );

      await expect(service.close('owner-1', 'opp-1')).resolves.toMatchObject({
        status: InvestmentStatus.CLOSED,
      });
      expect(prisma.investmentOpportunity.update).toHaveBeenCalledWith({
        where: { id: 'opp-1' },
        data: {
          status: InvestmentStatus.CLOSED,
          closedAt: expect.any(Date),
        },
        include: expect.any(Object),
      });
    });

    it('lets an admin close any OPEN round', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({
          status: InvestmentStatus.OPEN,
          farm: { ...farm, ownerId: 'owner-2' },
        }),
      );
      userRoles.hasRole.mockResolvedValue(true);
      prisma.investmentOpportunity.update.mockResolvedValue(
        storedOpportunity({ status: InvestmentStatus.CLOSED }),
      );

      await expect(service.close('admin-1', 'opp-1')).resolves.toMatchObject({
        status: InvestmentStatus.CLOSED,
      });
    });

    it('forbids a non-owner non-admin from closing', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({
          status: InvestmentStatus.OPEN,
          farm: { ...farm, ownerId: 'owner-2' },
        }),
      );

      await expect(service.close('user-2', 'opp-1')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('rejects closing a DRAFT', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity(),
      );

      await expect(service.close('owner-1', 'opp-1')).rejects.toThrow(
        ConflictException,
      );
    });

    it('cancels an OPEN round', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({ status: InvestmentStatus.OPEN }),
      );
      prisma.investmentOpportunity.update.mockResolvedValue(
        storedOpportunity({ status: InvestmentStatus.CANCELLED }),
      );

      await expect(service.cancel('owner-1', 'opp-1')).resolves.toMatchObject({
        status: InvestmentStatus.CANCELLED,
      });
    });
  });

  describe('derived values', () => {
    it('never stores derived values and computes them from units and price', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({
          totalUnits: 40,
          minUnitsPerInvestor: 5,
          committedUnits: 15,
          unitPrice: decimal('250.50'),
        }),
      );

      const result = await service.findOne('owner-1', 'opp-1');

      expect(result).toMatchObject({
        fundingTarget: '10020.00',
        minInvestmentAmount: '1252.50',
        availableUnits: 25,
        unitPrice: '250.50',
      });
    });
  });

  describe('yield return fields', () => {
    it('accepts a complete CROPS draft with yield terms', async () => {
      prisma.investmentOpportunity.findFirst.mockResolvedValue(
        storedOpportunity({
          returnType: ReturnType.CROPS,
          cropName: 'Wheat',
          expectedYieldPerUnit: decimal('1.50'),
          yieldUnit: YieldUnit.TON,
          returnBasis: null,
          payoutFrequency: null,
          profitSharePercentage: null,
        }),
      );
      prisma.investmentOpportunity.update.mockResolvedValue(
        storedOpportunity({ status: InvestmentStatus.PENDING_REVIEW }),
      );

      await expect(service.submit('owner-1', 'opp-1')).resolves.toMatchObject({
        status: InvestmentStatus.PENDING_REVIEW,
      });
    });
  });
});
