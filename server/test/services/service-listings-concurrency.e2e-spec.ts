import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { PrismaService } from '../../src/database/prisma.service.js';
import {
  Role,
  ServiceListingCategory,
  ServiceListingStatus,
  ServicePricingModel,
} from '../../src/generated/prisma/enums.js';
import { ServiceListingsService } from '../../src/modules/services/service-listings.service.js';
import { UserRolesService } from '../../src/modules/users/services/user-roles.service.js';

describe('Service listing review concurrency (e2e)', () => {
  const prisma = new PrismaService();
  const service = new ServiceListingsService(
    prisma as never,
    new UserRolesService(prisma as never) as never,
    {} as never,
  );

  let adminId: string;
  let providerId: string;
  let listingId: string;

  beforeAll(async () => {
    const suffix = randomUUID();

    const admin = await prisma.user.create({
      data: {
        fullName: 'Concurrency Admin',
        email: `admin-${suffix}@example.test`,
        roles: { create: [{ role: Role.ADMIN }] },
      },
      select: { id: true },
    });
    adminId = admin.id;

    const provider = await prisma.user.create({
      data: {
        fullName: 'Concurrency Provider',
        email: `provider-${suffix}@example.test`,
        roles: { create: [{ role: Role.SERVICE_PROVIDER }] },
      },
      select: { id: true },
    });
    providerId = provider.id;

    const listing = await prisma.serviceListing.create({
      data: {
        providerId,
        title: 'Concurrency listing review',
        category: ServiceListingCategory.IRRIGATION,
        pricingModel: ServicePricingModel.FIXED,
        price: '100.00',
        coverageAreas: ['CAIRO'],
        status: ServiceListingStatus.PENDING_REVIEW,
      },
      select: { id: true },
    });
    listingId = listing.id;
  });

  afterAll(async () => {
    await prisma.serviceListing.deleteMany({ where: { id: listingId } });
    await prisma.user.deleteMany({
      where: { id: { in: [adminId, providerId] } },
    });
    await prisma.$disconnect();
  });

  it('leaves a single consistent state when approve races reject', async () => {
    const results = await Promise.allSettled([
      service.approve(adminId, listingId),
      service.reject(adminId, listingId, { rejectionReason: 'Not now' }),
    ]);

    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictException);

    const approved = results[0].status === 'fulfilled';
    const winner = approved
      ? ServiceListingStatus.ACTIVE
      : ServiceListingStatus.DRAFT;

    const stored = await prisma.serviceListing.findUniqueOrThrow({
      where: { id: listingId },
      select: {
        status: true,
        publishedAt: true,
        reviewedAt: true,
        rejectionReason: true,
      },
    });

    expect(stored.status).toBe(winner);
    expect(stored.reviewedAt).not.toBeNull();
    expect(stored.publishedAt === null).toBe(!approved);
    expect(stored.rejectionReason).toBe(approved ? null : 'Not now');
  });
});
