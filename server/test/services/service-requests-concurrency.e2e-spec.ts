import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { PrismaService } from '../../src/database/prisma.service.js';
import {
  FarmType,
  Role,
  ServiceListingCategory,
  ServiceListingStatus,
  ServicePricingModel,
  ServiceRequestStatus,
} from '../../src/generated/prisma/enums.js';
import { ServiceRequestsService } from '../../src/modules/services/service-requests.service.js';
import { UserRolesService } from '../../src/modules/users/services/user-roles.service.js';
import { requireTestDatabase } from '../support/test-database-guard.mjs';

const testDb = process.env.HASAEL_SERVICES_TEST_DATABASE_URL;

/**
 * Real-database concurrency check for the service request lifecycle.
 *
 * The unit suite simulates the atomic UPDATE; this one races an accept (the
 * provider) against a cancel (the farm owner) on the same REQUESTED request to
 * prove that the conditional statement itself is what keeps the final state
 * consistent, so a double click cannot both accept and cancel.
 */
describe.skipIf(!testDb)(
  'Service request transition concurrency (disposable PostgreSQL)',
  () => {
    let prisma: PrismaService;
    let service: ServiceRequestsService;

    let providerId: string;
    let ownerId: string;
    let farmId: string;
    let listingId: string;
    let requestId: string;

    beforeAll(async () => {
      // Verified before the first client exists, so nothing can write elsewhere.
      vi.stubEnv(
        'DATABASE_URL',
        await requireTestDatabase('HASAEL_SERVICES_TEST_DATABASE_URL', {
          prefix: 'hasael_services_test_',
        }),
      );
      prisma = new PrismaService();
      service = new ServiceRequestsService(
        prisma as never,
        new UserRolesService(prisma as never) as never,
      );
      const suffix = randomUUID();

      const provider = await prisma.user.create({
        data: {
          fullName: 'Concurrency Provider',
          email: `provider-${suffix}@example.test`,
          roles: { create: [{ role: Role.SERVICE_PROVIDER }] },
        },
        select: { id: true },
      });
      providerId = provider.id;

      const owner = await prisma.user.create({
        data: {
          fullName: 'Concurrency Owner',
          email: `owner-${suffix}@example.test`,
          roles: { create: [{ role: Role.FARM_OWNER }] },
        },
        select: { id: true },
      });
      ownerId = owner.id;

      const farm = await prisma.farm.create({
        data: {
          ownerId,
          name: `Concurrency Farm ${suffix}`,
          nameKey: `concurrency farm ${suffix}`,
          farmType: FarmType.CROPS,
        },
        select: { id: true },
      });
      farmId = farm.id;

      const listing = await prisma.serviceListing.create({
        data: {
          providerId,
          title: 'Concurrency irrigation',
          category: ServiceListingCategory.IRRIGATION,
          pricingModel: ServicePricingModel.FIXED,
          price: '100.00',
          coverageAreas: ['CAIRO'],
          status: ServiceListingStatus.ACTIVE,
          publishedAt: new Date(),
        },
        select: { id: true },
      });
      listingId = listing.id;

      const request = await prisma.serviceRequest.create({
        data: {
          listingId,
          farmId,
          requesterId: ownerId,
          providerId,
          pricingModelSnapshot: ServicePricingModel.FIXED,
          priceSnapshot: '100.00',
          quantity: '1.00',
          estimatedTotal: '100.00',
          status: ServiceRequestStatus.REQUESTED,
        },
        select: { id: true },
      });
      requestId = request.id;
    });

    afterAll(async () => {
      vi.unstubAllEnvs();
      if (!prisma) return;
      await prisma.serviceRequest.deleteMany({ where: { id: requestId } });
      await prisma.serviceListing.deleteMany({ where: { id: listingId } });
      await prisma.farm.deleteMany({ where: { id: farmId } });
      await prisma.user.deleteMany({
        where: { id: { in: [providerId, ownerId] } },
      });
      await prisma.$disconnect();
    });

    it('leaves a single consistent state when accept races cancel', async () => {
      const results = await Promise.allSettled([
        service.accept(providerId, requestId),
        service.cancel(ownerId, requestId),
      ]);

      const fulfilled = results.filter(
        (result) => result.status === 'fulfilled',
      );
      const rejected = results.filter(
        (result): result is PromiseRejectedResult =>
          result.status === 'rejected',
      );

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(ConflictException);

      const winner =
        results[0].status === 'fulfilled' ? 'ACCEPTED' : 'CANCELLED';

      const stored = await prisma.serviceRequest.findUniqueOrThrow({
        where: { id: requestId },
        select: { status: true, respondedAt: true, cancelledAt: true },
      });

      expect(stored.status).toBe(winner);
      expect(stored.respondedAt === null).toBe(winner === 'CANCELLED');
      expect(stored.cancelledAt === null).toBe(winner === 'ACCEPTED');
    });
  },
);
