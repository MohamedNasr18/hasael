import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { FarmOwnerProfileService } from './farm-owner-profile.service.js';
import { InvestorProfileService } from './investor-profile.service.js';
import { ServiceProviderProfileService } from './service-provider-profile.service.js';

interface ProfileService {
  get(userId: string): Promise<unknown>;
  update(userId: string, dto: Record<string, string>): Promise<unknown>;
}

type ProfileServiceCtor = new (prisma: any) => ProfileService;

interface ProfileCase {
  label: string;
  service: ProfileServiceCtor;
  delegate: 'investorProfile' | 'farmOwnerProfile' | 'serviceProviderProfile';
  fields: Record<string, string>;
  emptyDefaults: Record<string, unknown>;
}

const cases: ProfileCase[] = [
  {
    label: 'investor',
    service: InvestorProfileService,
    delegate: 'investorProfile',
    fields: {
      investmentExperience: '5 years',
      bio: 'Long-term agricultural investor',
    },
    emptyDefaults: { investmentExperience: null, bio: null },
  },
  {
    label: 'farm owner',
    service: FarmOwnerProfileService,
    delegate: 'farmOwnerProfile',
    fields: {
      agriculturalExperience: '10 years',
      bio: 'Runs a family farm',
    },
    emptyDefaults: { agriculturalExperience: null, bio: null },
  },
  {
    label: 'service provider',
    service: ServiceProviderProfileService,
    delegate: 'serviceProviderProfile',
    fields: {
      businessName: 'Agri Services Co.',
      description: 'Irrigation and soil consulting',
    },
    emptyDefaults: { businessName: null, description: null },
  },
];

describe.each(cases)('$label profile service', (c) => {
  const prisma = {
    investorProfile: { findUnique: vi.fn(), upsert: vi.fn() },
    farmOwnerProfile: { findUnique: vi.fn(), upsert: vi.fn() },
    serviceProviderProfile: { findUnique: vi.fn(), upsert: vi.fn() },
  };
  let service: ProfileService;

  const delegate = () => prisma[c.delegate];

  beforeEach(() => {
    vi.clearAllMocks();
    service = new c.service(prisma);
  });

  describe('get', () => {
    it('returns an uninitialized default when the profile does not exist', async () => {
      delegate().findUnique.mockResolvedValue(null);

      await expect(service.get('user-1')).resolves.toMatchObject({
        id: null,
        userId: 'user-1',
        initialized: false,
        ...c.emptyDefaults,
      });
      expect(delegate().findUnique).toHaveBeenCalledWith({
        where: { userId: 'user-1' },
      });
    });

    it('returns the stored profile marked as initialized', async () => {
      const stored = {
        id: 'profile-1',
        userId: 'user-1',
        ...c.fields,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      delegate().findUnique.mockResolvedValue(stored);

      await expect(service.get('user-1')).resolves.toEqual({
        ...stored,
        initialized: true,
      });
    });
  });

  describe('update', () => {
    it('rejects an empty update without touching the database', async () => {
      await expect(service.update('user-1', {})).rejects.toThrow(
        BadRequestException,
      );
      expect(delegate().upsert).not.toHaveBeenCalled();
    });

    it('creates the profile on first update and marks it initialized', async () => {
      const stored = {
        id: 'profile-1',
        userId: 'user-1',
        ...c.fields,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      delegate().upsert.mockResolvedValue(stored);

      await expect(service.update('user-1', c.fields)).resolves.toEqual({
        ...stored,
        initialized: true,
      });
      expect(delegate().upsert).toHaveBeenCalledWith({
        where: { userId: 'user-1' },
        create: { userId: 'user-1', ...c.fields },
        update: { ...c.fields },
      });
    });

    it('sends only the provided fields to Prisma', async () => {
      const [firstKey] = Object.keys(c.fields);
      const partial = { [firstKey]: c.fields[firstKey] };
      delegate().upsert.mockResolvedValue({
        id: 'profile-1',
        userId: 'user-1',
        ...partial,
      });

      await service.update('user-1', partial);

      expect(delegate().upsert).toHaveBeenCalledWith({
        where: { userId: 'user-1' },
        create: { userId: 'user-1', ...partial },
        update: { ...partial },
      });
    });
  });
});
