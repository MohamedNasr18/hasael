import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DatabaseModule } from '../src/database/database.module.js';
import { PrismaService } from '../src/database/prisma.service.js';
import {
  FarmType,
  InvestmentStatus,
  ReturnType,
} from '../src/generated/prisma/enums.js';
import { FarmsModule } from '../src/modules/farms/farms.module.js';
import { requireTestDatabase } from './support/test-database-guard.mjs';

const testDb = process.env.HASAEL_CATALOG_TEST_DATABASE_URL;
const suite = testDb ? describe : describe.skip;

suite('Public marketplace catalog (disposable PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let path: string;
  let ownerId: string;
  let coverRoundId: string;
  let orchardRoundId: string;
  const hiddenIds: string[] = [];
  const cloud = 'https://res.cloudinary.com/demo';
  const cover = cloud + '/image/upload/sample.jpg';
  const galleryImage =
    cloud + '/image/upload/samples/landscapes/beach-boat.jpg';

  beforeAll(async () => {
    vi.stubEnv(
      'DATABASE_URL',
      await requireTestDatabase('HASAEL_CATALOG_TEST_DATABASE_URL', {
        prefix: 'hasael_catalog_test_',
      }),
    );
    vi.stubEnv('CLOUDINARY_CLOUD_NAME', 'demo');
    const module = await Test.createTestingModule({
      imports: [DatabaseModule, FarmsModule],
    }).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.listen(0, '127.0.0.1');
    path = (await app.getUrl()) + '/investment-opportunities/catalog';
    prisma = app.get(PrismaService);
    const owner = await prisma.user.create({
      data: {
        fullName: 'Private Catalog Owner',
        email: randomUUID() + '@example.test',
      },
    });
    ownerId = owner.id;
    const approved = new Date('2026-01-01T00:00:00Z');
    const farm = (name: string, options = {}) =>
      prisma.farm.create({
        data: {
          name,
          ownerId,
          farmType: FarmType.CROPS,
          country: 'Egypt',
          city: 'Faiyum',
          address: 'PRIVATE STREET',
          latitude: 29.305312,
          longitude: 30.823771,
          sizeInHectares: '14.25',
          annualRevenue: '300000.00',
          ...options,
        },
      });
    const round = (farmId: string, title: string, options = {}) =>
      prisma.investmentOpportunity.create({
        data: {
          farmId,
          title,
          status: InvestmentStatus.OPEN,
          unitPrice: '10000.25',
          landValue: '400000.00',
          totalUnits: 100,
          committedUnits: 20,
          minUnitsPerInvestor: 2,
          currency: 'EGP',
          returnType: ReturnType.CASH,
          termsAndConditions: 'Public terms',
          reviewedById: ownerId,
          reviewedAt: approved,
          publishedAt: approved,
          ...options,
        },
      });
    const pictured = await farm('Faiyum Garden');
    const orchard = await farm('مزرعة الزيتون', {
      sizeInHectares: '8.50',
      city: null,
      farmType: FarmType.HORTICULTURE,
    });
    coverRoundId = (
      await round(pictured.id, 'Faiyum field', { maxUnitsPerInvestor: 7 })
    ).id;
    orchardRoundId = (
      await round(orchard.id, 'فرصة الزيتون', {
        minUnitsPerInvestor: 3,
        maxUnitsPerInvestor: null,
      })
    ).id;
    const photo = (
      publicId: string,
      secureUrl: string,
      sortOrder: number,
      isCover = false,
    ) => ({
      farmId: pictured.id,
      publicId,
      secureUrl,
      sortOrder,
      isCover,
      format: 'jpg',
      width: 800,
      height: 600,
      bytes: 1000,
    });
    await prisma.farmImage.createMany({
      data: [
        photo('sample', cover, 2, true),
        photo('samples/landscapes/beach-boat', galleryImage, 1),
        photo('private', cloud + '/image/authenticated/private.jpg', 0),
        photo('signed', cloud + '/image/upload/s--bad--/signed.jpg', 3),
        photo('token', cloud + '/image/upload/token.jpg?token=secret', 4),
        {
          ...photo(
            'private-cover',
            cloud + '/image/authenticated/private-cover.jpg',
            0,
            true,
          ),
          farmId: orchard.id,
        },
      ],
    });
    for (const [label, changes, farmChanges] of [
      ['draft', { status: InvestmentStatus.DRAFT }, {}],
      ['pending', { status: InvestmentStatus.PENDING_REVIEW }, {}],
      ['unpublished', { publishedAt: null }, {}],
      ['unreviewed', { reviewedAt: null }, {}],
      ['closed', { status: InvestmentStatus.CLOSED }, {}],
      ['cancelled', { status: InvestmentStatus.CANCELLED }, {}],
      ['subscribed', { status: InvestmentStatus.FULLY_SUBSCRIBED }, {}],
      ['expired', { investmentDeadline: approved }, {}],
      ['full', { committedUnits: 100 }, {}],
      ['deleted', {}, { deletedAt: approved }],
    ] as const) {
      hiddenIds.push(
        (await round((await farm(label, farmChanges)).id, label, changes)).id,
      );
    }
  }, 30000);

  afterAll(async () => {
    try {
      if (ownerId) await prisma.user.delete({ where: { id: ownerId } });
    } finally {
      await app?.close();
      vi.unstubAllEnvs();
    }
  });

  it('returns eligible opportunities anonymously, with page totals and stable sort', async () => {
    const response = await fetch(path + '?page=2&pageSize=1&sort=area-asc');
    expect(response.status).toBe(200);
    const page = await response.json();
    expect(page).toMatchObject({
      items: [{ id: coverRoundId }],
      totalItems: 2,
      page: 2,
      pageSize: 1,
      categories: ['CROPS', 'HORTICULTURE'],
      locations: ['Egypt', 'Faiyum'],
    });
    if (process.env.HASAEL_CATALOG_BROWSER === '1') {
      console.log(
        'Catalog list response excerpt',
        JSON.stringify({
          ...page,
          items: page.items.map(
            ({ id, title }: { id: string; title: string }) => ({ id, title }),
          ),
        }),
      );
    }
    const listing = await (await fetch(path)).json();
    for (const item of listing.items)
      expect(item).not.toHaveProperty('maxUnitsPerInvestor');
    expect(JSON.stringify(listing)).not.toMatch(
      /latitude|longitude|address|ownerId|reviewedById|private-cover/,
    );
    expect(listing.items.map(({ id }: { id: string }) => id).sort()).toEqual(
      [coverRoundId, orchardRoundId].sort(),
    );
    for (const id of hiddenIds)
      expect((await fetch(path + '/' + id)).status).toBe(404);
  });

  it.each([
    ['?q=FAIYUM+Garden', 'cover'],
    ['?q=' + encodeURIComponent('الزيتون'), 'orchard'],
    ['?category=CROPS&location=Faiyum&minArea=14&maxArea=15', 'cover'],
    ['?category=HORTICULTURE&location=Egypt', 'orchard'],
  ])('filters public data with %s', async (query, match) => {
    const response = await fetch(path + query);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.totalItems).toBe(1);
    expect(body.items[0].id).toBe(
      match === 'cover' ? coverRoundId : orchardRoundId,
    );
  });

  it('treats unknown returns and escaped wildcards honestly and validates the query', async () => {
    for (const q of ['?minReturn=0', '?q=%25', '?location=Hidden']) {
      expect(await (await fetch(path + q)).json()).toMatchObject({
        items: [],
        totalItems: 0,
      });
    }
    for (const q of [
      '?page=0',
      '?pageSize=101',
      '?minArea=9&maxArea=2',
      '?category=BAD',
    ]) {
      expect((await fetch(path + q)).status).toBe(400);
    }
  });

  it('returns configured minimum and nullable maximum for public details', async () => {
    for (const [id, minUnitsPerInvestor, maxUnitsPerInvestor] of [
      [coverRoundId, 2, 7],
      [orchardRoundId, 3, null],
    ] as const) {
      const response = await fetch(path + '/' + id);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        minUnitsPerInvestor,
        maxUnitsPerInvestor,
      });
    }
  });

  it('returns the designated cover and gallery in order with no private data', async () => {
    const result = await fetch(path + '/' + coverRoundId);
    expect(result.status).toBe(200);
    const body = await result.json();
    expect(body).toMatchObject({
      id: coverRoundId,
      title: 'Faiyum field',
      status: 'OPEN',
      unitPrice: '10000.25',
      fundingTarget: '1000025.00',
      totalUnits: 100,
      availableUnits: 80,
      committedUnits: 20,
      commitmentProgressPercentage: '20.00',
      expectedAnnualReturn: null,
      farm: {
        city: 'Faiyum',
        country: 'Egypt',
        coverImageUrl: cover,
        imageUrl: cover,
      },
    });
    expect(
      body.farm.gallery.map(
        ({ url, isCover }: { url: string; isCover: boolean }) => ({
          url,
          isCover,
        }),
      ),
    ).toEqual([
      { url: galleryImage, isCover: false },
      { url: cover, isCover: true },
    ]);
    const serialized = JSON.stringify(body);
    expect(serialized).not.toMatch(
      /latitude|longitude|address|PRIVATE STREET|Private Catalog Owner|ownerId|investorId|reviewedById|secureUrl|publicId|authenticated|annualRevenue|token=|s--bad--/,
    );
    const withoutMedia = await (
      await fetch(path + '/' + orchardRoundId)
    ).json();
    expect(withoutMedia.farm).toMatchObject({
      coverImageUrl: null,
      imageUrl: null,
      gallery: [],
    });
    expect((await fetch(path + '/' + randomUUID())).status).toBe(404);
    expect((await fetch(path + '/invalid')).status).toBe(400);
    if (process.env.HASAEL_CATALOG_BROWSER === '1') {
      console.log(
        'Catalog verification response excerpt',
        JSON.stringify({
          detail: {
            id: body.id,
            title: body.title,
            status: body.status,
            unitPrice: body.unitPrice,
            availableUnits: body.availableUnits,
            farm: body.farm,
          },
        }),
      );
    }
  });

  it.skipIf(process.env.HASAEL_CATALOG_BROWSER !== '1')(
    'runs the existing frontend browser contract against this API',
    async () => {
      const cwd = resolve('../../hasael-frontend');
      const { stdout } = await promisify(execFile)(
        process.execPath,
        ['tests/investment-details.browser.mjs'],
        {
          cwd,
          env: {
            ...process.env,
            HASAEL_PUBLIC_TEST_API: path.replace(
              '/investment-opportunities/catalog',
              '',
            ),
          },
          timeout: 150000,
        },
      );
      console.log(stdout);
    },
    160000,
  );
});
