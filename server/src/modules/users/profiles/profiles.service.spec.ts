import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client.js';
import { Role } from '../../../generated/prisma/enums.js';
import { FarmOwnerProfileService } from './farm-owner-profile.service.js';
import { InvestorProfileService } from './investor-profile.service.js';
import { ServiceProviderProfileService } from './service-provider-profile.service.js';

interface ProfileService {
  get(userId: string): Promise<unknown>;
  update(userId: string, dto: Record<string, unknown>): Promise<unknown>;
  getCompletion(userId: string): Promise<unknown>;
  complete(userId: string): Promise<unknown>;
}

type ProfileServiceCtor = new (prisma: any) => ProfileService;

interface ProfileCase {
  label: string;
  role: Role;
  service: ProfileServiceCtor;
  delegate: 'investorProfile' | 'farmOwnerProfile' | 'serviceProviderProfile';
  fields: Record<string, unknown>;
  requiredFields: string[];
  emptyDefaults: Record<string, unknown>;
}

const cases: ProfileCase[] = [
  {
    label: 'investor',
    role: Role.INVESTOR,
    service: InvestorProfileService,
    delegate: 'investorProfile',
    fields: {
      bio: 'Long-term agricultural investor',
      country: 'Egypt',
      city: 'Cairo',
      investmentExperience: 'EXPERIENCED',
      agriculturalInterests: ['CROPS', 'EXPORT'],
      investmentGoals: 'Support sustainable farms',
    },
    requiredFields: [
      'investmentExperience',
      'agriculturalInterests',
      'investmentGoals',
    ],
    emptyDefaults: {
      investmentExperience: null,
      agriculturalInterests: [],
      investmentGoals: null,
    },
  },
  {
    label: 'farm owner',
    role: Role.FARM_OWNER,
    service: FarmOwnerProfileService,
    delegate: 'farmOwnerProfile',
    fields: {
      bio: 'Runs a family farm',
      country: 'Egypt',
      city: 'Alexandria',
      yearsOfExperience: 10,
      agriculturalExpertise: ['CROP_FARMING', 'IRRIGATION'],
      professionalBackground: 'Agricultural engineer',
    },
    requiredFields: [
      'yearsOfExperience',
      'agriculturalExpertise',
      'professionalBackground',
    ],
    emptyDefaults: {
      yearsOfExperience: null,
      agriculturalExpertise: [],
      professionalBackground: null,
    },
  },
  {
    label: 'service provider',
    role: Role.SERVICE_PROVIDER,
    service: ServiceProviderProfileService,
    delegate: 'serviceProviderProfile',
    fields: {
      bio: 'Irrigation consultant',
      country: 'Egypt',
      city: 'Giza',
      yearsOfExperience: 8,
      areasOfExpertise: ['IRRIGATION', 'SOIL_TESTING'],
      professionalBackground: 'Agronomy graduate',
      businessName: 'Agri Services Co.',
    },
    requiredFields: [
      'yearsOfExperience',
      'areasOfExpertise',
      'professionalBackground',
      'businessName',
    ],
    emptyDefaults: {
      yearsOfExperience: null,
      areasOfExpertise: [],
      professionalBackground: null,
      businessName: null,
    },
  },
];

describe.each(cases)('$label profile service', (c) => {
  const prisma = {
    investorProfile: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
    },
    farmOwnerProfile: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
    },
    serviceProviderProfile: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
    },
  };
  let service: ProfileService;

  const delegate = () => prisma[c.delegate];
  const requiredList = c.requiredFields.find((key) =>
    Array.isArray(c.emptyDefaults[key]),
  )!;

  const storedProfile = (overrides: Record<string, unknown> = {}) => ({
    id: 'profile-1',
    userId: 'user-1',
    ...c.fields,
    isCompleted: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  });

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
        isCompleted: false,
        initialized: false,
        ...c.emptyDefaults,
      });
      expect(delegate().findUnique).toHaveBeenCalledWith({
        where: { userId: 'user-1' },
      });
    });

    it('returns the stored profile marked as initialized', async () => {
      const stored = storedProfile();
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
      const stored = storedProfile();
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

    it('sends only the provided fields to Prisma (partial update)', async () => {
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

    it('invalidates completion when a required list is cleared', async () => {
      const cleared = { [requiredList]: [] };
      delegate().upsert.mockResolvedValue(storedProfile(cleared));
      await expect(service.update('user-1', cleared)).resolves.toMatchObject({
        isCompleted: false,
      });
      expect(delegate().upsert).toHaveBeenCalledWith({
        where: { userId: 'user-1' },
        create: { userId: 'user-1', ...cleared },
        update: { ...cleared, isCompleted: false },
      });
    });
  });

  describe('completion', () => {
    it('reports older incomplete data even when its stored flag is true', async () => {
      delegate().findUnique.mockResolvedValue(
        storedProfile({ [requiredList]: [], isCompleted: true }),
      );
      await expect(service.get('user-1')).resolves.toMatchObject({
        isCompleted: false,
      });
      await expect(service.getCompletion('user-1')).resolves.toMatchObject({
        isCompleted: false,
        missingFields: [requiredList],
      });
    });

    it('reports every required field as missing for an uninitialized profile', async () => {
      delegate().findUnique.mockResolvedValue(null);

      await expect(service.getCompletion('user-1')).resolves.toEqual({
        role: c.role,
        isCompleted: false,
        missingFields: c.requiredFields,
      });
    });

    it('reports no missing fields when the profile is filled', async () => {
      delegate().findUnique.mockResolvedValue(storedProfile());

      await expect(service.getCompletion('user-1')).resolves.toEqual({
        role: c.role,
        isCompleted: false,
        missingFields: [],
      });
    });

    it('rejects completing a profile with missing required fields', async () => {
      delegate().findUnique.mockResolvedValue(null);

      await expect(service.complete('user-1')).rejects.toThrow(
        BadRequestException,
      );
      expect(delegate().update).not.toHaveBeenCalled();
    });

    it('marks a filled profile as completed', async () => {
      delegate().findUnique.mockResolvedValue(storedProfile());
      delegate().update.mockResolvedValue(storedProfile({ isCompleted: true }));

      await expect(service.complete('user-1')).resolves.toMatchObject({
        isCompleted: true,
        initialized: true,
      });
      expect(delegate().update).toHaveBeenCalledWith({
        where: { userId: 'user-1', [requiredList]: { isEmpty: false } },
        data: { isCompleted: true },
      });
    });

    it('rejects completion when a required list is cleared after validation', async () => {
      delegate().findUnique.mockResolvedValue(storedProfile());
      delegate().update.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Record no longer matches', {
          code: 'P2025',
          clientVersion: 'test',
        }),
      );
      await expect(service.complete('user-1')).rejects.toThrow(
        BadRequestException,
      );
    });
  });
});

describe('completion independence across roles', () => {
  it('completing one profile never touches another role profile', async () => {
    const prisma = {
      investorProfile: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'investor-1',
          userId: 'user-1',
          investmentExperience: 'EXPERIENCED',
          agriculturalInterests: ['CROPS'],
          investmentGoals: 'Grow',
          isCompleted: false,
        }),
        update: vi.fn().mockResolvedValue({ isCompleted: true }),
        upsert: vi.fn(),
      },
      farmOwnerProfile: {
        findUnique: vi.fn(),
        update: vi.fn(),
        upsert: vi.fn(),
      },
      serviceProviderProfile: {
        findUnique: vi.fn(),
        update: vi.fn(),
        upsert: vi.fn(),
      },
    };

    const investor = new InvestorProfileService(prisma as never);
    const farmOwner = new FarmOwnerProfileService(prisma as never);
    const serviceProvider = new ServiceProviderProfileService(prisma as never);

    const result = await investor.complete('user-1');

    expect(result).toMatchObject({ isCompleted: true });
    expect(prisma.farmOwnerProfile.update).not.toHaveBeenCalled();
    expect(prisma.serviceProviderProfile.update).not.toHaveBeenCalled();
    expect(farmOwner).toBeDefined();
    expect(serviceProvider).toBeDefined();
  });
});
