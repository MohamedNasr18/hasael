import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../src/database/prisma.service.js';
import {
  FarmType,
  InvestmentState,
  InvestmentStatus,
  ReturnType,
  Role,
} from '../../src/generated/prisma/enums.js';
import { InvestmentsService } from '../../src/modules/investments/investments.service.js';

/**
 * Real-database concurrency check for unit reservation.
 *
 * The unit suite simulates the atomic UPDATE; this one runs overlapping
 * reservations against PostgreSQL to prove that the conditional statement
 * itself (not application-level locking) is what prevents overselling.
 */
describe('Investment reservation concurrency (e2e)', () => {
  const TOTAL_UNITS = 10;
  const ATTEMPTS = 14;

  const prisma = new PrismaService();
  const service = new InvestmentsService(
    prisma as never,
    new ConfigService() as never,
  );

  let ownerId: string;
  let farmId: string;
  let opportunityId: string;
  let investorIds: string[] = [];

  beforeAll(async () => {
    const suffix = randomUUID();

    const owner = await prisma.user.create({
      data: {
        fullName: 'Concurrency Owner',
        email: `owner-${suffix}@example.test`,
        roles: { create: [{ role: Role.FARM_OWNER }] },
      },
      select: { id: true },
    });
    ownerId = owner.id;

    const investorEmails: string[] = [];
    for (let index = 0; index < ATTEMPTS; index += 1) {
      investorEmails.push(`investor-${index}-${suffix}@example.test`);
    }

    const investors = await Promise.all(
      investorEmails.map((email) =>
        prisma.user.create({
          data: {
            fullName: 'Concurrency Investor',
            email,
            roles: { create: [{ role: Role.INVESTOR }] },
          },
          select: { id: true },
        }),
      ),
    );
    investorIds = investors.map((investor) => investor.id);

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

    const opportunity = await prisma.investmentOpportunity.create({
      data: {
        farmId,
        title: 'Concurrency round',
        status: InvestmentStatus.OPEN,
        currency: 'EGP',
        landValue: '10000.00',
        totalUnits: TOTAL_UNITS,
        unitPrice: '100.00',
        minUnitsPerInvestor: 1,
        returnType: ReturnType.CASH,
        investmentDeadline: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
      select: { id: true },
    });
    opportunityId = opportunity.id;
  });

  afterAll(async () => {
    await prisma.investment.deleteMany({ where: { opportunityId } });
    await prisma.investmentOpportunity.deleteMany({
      where: { id: opportunityId },
    });
    await prisma.farm.deleteMany({ where: { id: farmId } });
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, ...investorIds] } } });
    await prisma.$disconnect();
  });

  it('never oversells when many investors race for the last units', async () => {
    const results = await Promise.allSettled(
      investorIds.map((investorId) =>
        service.reserve(investorId, { opportunityId, units: 1 }),
      ),
    );

    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter(
      (result): result is PromiseRejectedResult =>
        result.status === 'rejected',
    );

    expect(fulfilled).toHaveLength(TOTAL_UNITS);
    expect(rejected).toHaveLength(ATTEMPTS - TOTAL_UNITS);
    rejected.forEach((result) =>
      expect(result.reason).toBeInstanceOf(ConflictException),
    );

    const opportunity = await prisma.investmentOpportunity.findUniqueOrThrow({
      where: { id: opportunityId },
      select: { committedUnits: true, status: true },
    });
    expect(opportunity.committedUnits).toBe(TOTAL_UNITS);
    expect(opportunity.status).toBe(InvestmentStatus.FULLY_SUBSCRIBED);

    const investments = await prisma.investment.findMany({
      where: { opportunityId },
      select: { units: true, status: true },
    });
    expect(investments).toHaveLength(TOTAL_UNITS);
    expect(
      investments.every(
        (investment) => investment.status === InvestmentState.PENDING_PAYMENT,
      ),
    ).toBe(true);
    expect(
      investments.reduce((total, investment) => total + investment.units, 0),
    ).toBe(TOTAL_UNITS);
  });
});
