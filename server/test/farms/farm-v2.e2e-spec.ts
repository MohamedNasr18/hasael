import { randomUUID } from 'node:crypto';
import {
  type ExecutionContext,
  type INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DatabaseModule } from '../../src/database/database.module.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import { PrismaExceptionFilter } from '../../src/common/filters/prisma-exception.filter.js';
import { Role } from '../../src/generated/prisma/enums.js';
import { JwtAuthGuard } from '../../src/modules/auth/guards/jwt-auth.guard.js';
import { FarmImagesService } from '../../src/modules/farms/farm-images.service.js';
import { FarmsModule } from '../../src/modules/farms/farms.module.js';
import { FarmsService } from '../../src/modules/farms/farms.service.js';
import { requireTestDatabase } from '../support/test-database-guard.mjs';

const testDb = process.env.HASAEL_FARM_TEST_DATABASE_URL;

/**
 * Farm Management over HTTP against disposable PostgreSQL. Only the JWT
 * identity is stubbed (x-test-user / x-test-role headers); the RolesGuard
 * still reads assigned roles from the database and ActiveFarmOwnerGuard still
 * checks the session's active role.
 */
describe.skipIf(!testDb)('Farm V2 management (disposable PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  const owner = randomUUID();
  const other = randomUUID();
  const investor = randomUUID();
  const dual = randomUUID();
  let farmId: string;
  let draftId: string;
  let png: Buffer;

  const as = (user: string, role: Role = Role.FARM_OWNER) => ({
    'x-test-user': user,
    'x-test-role': role,
  });

  // Exactly what the Create Farm form sends (api.ts createFarm + v2.ts extraFields).
  const formPayload = () => ({
    name: 'Al Nour ' + randomUUID().slice(0, 8),
    farmType: 'CROPS',
    description: 'Drip-irrigated citrus',
    city: 'Fayoum',
    address: 'Road 12 · Fayoum',
    latitude: 29.3084,
    longitude: 30.8428,
    sizeInHectares: 12.5,
    status: 'Under cultivation',
    crops: 'Oranges, mandarins',
    estimatedValue: '5000000.00',
    landPrice: '4200000',
    annualOperatingCosts: '150000.50',
    annualRevenue: '12345678901234.56',
    currency: 'EGP',
    investmentAvailable: true,
    investment: {
      title: 'Al Nour – 2027',
      landValue: '5000000',
      totalUnits: 500,
      unitPrice: '10000',
      minUnitsPerInvestor: 2,
      startDate: '2027-01-01',
      endDate: '2027-12-31',
      returnType: 'CASH',
      returnBasis: 'PROFIT_SHARE',
      payoutFrequency: 'QUARTERLY',
      profitSharePercentage: '20',
    },
  });

  beforeAll(async () => {
    vi.stubEnv(
      'DATABASE_URL',
      await requireTestDatabase('HASAEL_FARM_TEST_DATABASE_URL', {
        prefix: 'hasael_farm_test_',
      }),
    );
    for (const key of ['NAME', 'API_KEY', 'API_SECRET'])
      vi.stubEnv('CLOUDINARY_' + (key === 'NAME' ? 'CLOUD_NAME' : key), '');

    const module = await Test.createTestingModule({
      imports: [DatabaseModule, FarmsModule],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(ctx: ExecutionContext) {
          const req = ctx.switchToHttp().getRequest<{
            headers: Record<string, string>;
            user?: object;
          }>();
          if (!req.headers['x-test-user']) return false;
          req.user = {
            userId: req.headers['x-test-user'],
            activeRole: req.headers['x-test-role'],
          };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    app.useGlobalFilters(new PrismaExceptionFilter());
    await app.init();
    http = request(app.getHttpServer());
    prisma = app.get(PrismaService);

    for (const [id, roles] of [
      [owner, [Role.FARM_OWNER, Role.INVESTOR]],
      [other, [Role.FARM_OWNER]],
      [investor, [Role.INVESTOR]],
      [dual, [Role.FARM_OWNER, Role.ADMIN]],
    ] as const)
      await prisma.user.create({
        data: {
          id,
          email: id + '@example.test',
          fullName: 'Farm fixture',
          roles: { create: roles.map((role) => ({ role })) },
        },
      });
    png = await sharp({
      create: { width: 4, height: 4, channels: 3, background: 'green' },
    })
      .png()
      .toBuffer();
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    if (prisma) {
      const ids = [owner, other, investor, dual];
      await prisma.investmentOpportunity.deleteMany({
        where: { farm: { ownerId: { in: ids } } },
      });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
    await app?.close();
  });

  it('creates a farm from the full V2 form payload (was 400) and persists every field', async () => {
    const payload = formPayload();
    const res = await http
      .post('/farms')
      .set(as(owner))
      .send(payload)
      .expect(201);
    farmId = res.body.id;
    expect(res.body).toMatchObject({
      ownerId: owner,
      status: 'Under cultivation',
      crops: 'Oranges, mandarins',
      latitude: 29.3084,
      longitude: 30.8428,
      currency: 'EGP',
      estimatedValue: '5000000',
      landPrice: '4200000',
      annualOperatingCosts: '150000.5',
      annualRevenue: '12345678901234.56',
      sizeInHectares: 12.5,
      photos: [],
      investmentOpportunities: [{ title: 'Al Nour – 2027', status: 'DRAFT' }],
    });
    draftId = res.body.investmentOpportunities[0].id;

    const row = await prisma.farm.findUniqueOrThrow({
      where: { id: farmId },
      include: { investmentOpportunities: true },
    });
    expect(row.annualRevenue?.toFixed(2)).toBe('12345678901234.56');
    expect(row.estimatedValue?.toFixed(2)).toBe('5000000.00');
    expect([row.status, row.crops, row.latitude, row.longitude]).toEqual([
      'Under cultivation',
      'Oranges, mandarins',
      29.3084,
      30.8428,
    ]);
    expect(row.investmentOpportunities).toHaveLength(1);
    expect(row.investmentOpportunities[0]).toMatchObject({
      status: 'DRAFT',
      totalUnits: 500,
      minUnitsPerInvestor: 2,
    });
  });

  it('keeps validation strict and protected fields server-controlled', async () => {
    const res = await http
      .post('/farms')
      .set(as(owner))
      .send({ ...formPayload(), ownerId: other, deletedAt: null })
      .expect(400);
    expect(res.body.message).toEqual(
      expect.arrayContaining([
        'property ownerId should not exist',
        'property deletedAt should not exist',
      ]),
    );
    await http
      .post('/farms')
      .set(as(owner))
      .send({
        ...formPayload(),
        investment: { ...formPayload().investment, status: 'OPEN' },
      })
      .expect(400);
    await http
      .post('/farms')
      .set(as(owner))
      .send({ ...formPayload(), currency: 'USD' })
      .expect(400);
  });

  it('requires an assigned FARM_OWNER role to create', async () => {
    await http
      .post('/farms')
      .set(as(investor, Role.INVESTOR))
      .send(formPayload())
      .expect(403);
    await http.post('/farms').send(formPayload()).expect(403);
  });

  it('rolls the farm back when the nested draft fails', async () => {
    const payload = formPayload();
    payload.investment.unitPrice = '999999999999999';
    await http.post('/farms').set(as(owner)).send(payload).expect(400);
    payload.investment.unitPrice = '10000';
    payload.investment.minUnitsPerInvestor = 501;
    await http.post('/farms').set(as(owner)).send(payload).expect(400);
    expect(await prisma.farm.count({ where: { name: payload.name } })).toBe(0);
  });

  it('creates a farm without investment or finance', async () => {
    const res = await http
      .post('/farms')
      .set(as(owner))
      .send({
        name: 'Plain ' + randomUUID().slice(0, 8),
        farmType: 'MIXED',
        city: 'Giza',
        address: 'Giza',
        sizeInHectares: 3,
        status: 'Fallow',
        crops: 'None',
      })
      .expect(201);
    expect(res.body).toMatchObject({
      estimatedValue: null,
      currency: null,
      latitude: null,
      investmentOpportunities: [],
    });
  });

  it('lists My Farms with private fields only for the owner and no-store caching', async () => {
    const mine = await http
      .get('/farms')
      .query({ ownerId: owner, page: 1, limit: 12 })
      .set(as(owner))
      .expect(200);
    expect(mine.headers['cache-control']).toBe('private, no-store');
    expect(mine.body.total).toBe(2);
    expect(mine.body.items.map((f: { id: string }) => f.id)).toContain(farmId);
    expect(
      mine.body.items.find((f: { id: string }) => f.id === farmId),
    ).toMatchObject({ landPrice: '4200000', crops: 'Oranges, mandarins' });

    const theirs = await http
      .get('/farms/' + farmId)
      .set(as(other))
      .expect(200);
    for (const key of [
      'landPrice',
      'estimatedValue',
      'annualRevenue',
      'annualOperatingCosts',
      'currency',
      'status',
      'crops',
      'latitude',
      'longitude',
      'photos',
      'investmentOpportunities',
    ])
      expect(theirs.body).not.toHaveProperty(key);
  });

  it('updates a farm from the Edit Farm payload and persists across reads', async () => {
    await http
      .patch('/farms/' + farmId)
      .set(as(owner))
      .send({
        name: 'Al Nour Renamed',
        city: 'Minya',
        address: 'Road 7 · Minya',
        status: 'Harvesting',
        crops: 'Wheat',
        description: 'Updated',
        latitude: 28.1,
        longitude: 30.75,
        landPrice: '4300000.25',
        currency: 'EGP',
      })
      .expect(200);
    const read = await http
      .get('/farms/' + farmId)
      .set(as(owner))
      .expect(200);
    expect(read.body).toMatchObject({
      name: 'Al Nour Renamed',
      city: 'Minya',
      status: 'Harvesting',
      crops: 'Wheat',
      latitude: 28.1,
      longitude: 30.75,
      landPrice: '4300000.25',
      estimatedValue: '5000000',
    });
    await http
      .patch('/farms/' + farmId)
      .set(as(owner))
      .send({ latitude: 28.1 })
      .expect(400);
    await http
      .patch('/farms/' + farmId)
      .set(as(other))
      .send({ crops: 'Hijack' })
      .expect(403);
    await http
      .patch('/farms/' + farmId)
      .set(as(owner))
      .send({ investmentAvailable: true })
      .expect(400);
  });

  it('routes image operations (registered, owner and active-role scoped)', async () => {
    // Unconfigured storage is reported clearly rather than 404 (unregistered route).
    const res = await http
      .post('/farms/' + farmId + '/images?cover=true')
      .set(as(owner))
      .attach('images', png, 'farm.png')
      .expect(503);
    expect(res.body.message).toMatch(/Cloudinary/);
    await http
      .post('/farms/' + farmId + '/images')
      .set(as(owner, Role.INVESTOR))
      .attach('images', png, 'farm.png')
      .expect(403);
    await http
      .post('/farms/' + farmId + '/images')
      .set(as(other))
      .attach('images', png, 'farm.png')
      .expect(404);
    await http
      .delete('/farms/' + farmId + '/images/' + randomUUID())
      .set(as(owner))
      .expect(404);
  });

  it('manages gallery upload, cover change, removal and ownership', async () => {
    const cloud = {
      ensureConfigured: vi.fn(),
      upload: vi.fn().mockImplementation((publicId: string) =>
        Promise.resolve({
          secureUrl: 'https://example.test/' + publicId + '.webp',
          format: 'webp',
          bytes: 40,
          width: 4,
          height: 4,
        }),
      ),
      destroy: vi.fn().mockResolvedValue(undefined),
    };
    const photos = new FarmImagesService(prisma, cloud as never);
    const farms = app.get(FarmsService);
    const file = { buffer: png, mimetype: 'image/png' } as Express.Multer.File;

    const [a, b] = await photos.upload(owner, farmId, [file, file], true);
    expect([a.isCover, b.isCover]).toEqual([true, false]);
    expect((await farms.findOne(farmId, owner)).photos).toHaveLength(2);
    await expect(photos.change(other, farmId, a.id, true)).rejects.toThrow(
      'Farm not found',
    );
    await photos.change(owner, farmId, b.id, false);
    expect(
      await prisma.farmImage.findMany({ where: { farmId, isCover: true } }),
    ).toMatchObject([{ id: b.id }]);
    await photos.change(owner, farmId, b.id, true);
    expect(
      await prisma.farmImage.findMany({ where: { farmId } }),
    ).toMatchObject([{ id: a.id, isCover: true }]);
    expect(cloud.destroy).toHaveBeenCalledOnce();
    await photos.change(owner, farmId, a.id, true);
    expect(await prisma.farmImage.count({ where: { farmId } })).toBe(0);
  });

  it('submits the nested draft through the existing lifecycle', async () => {
    await http
      .post('/investment-opportunities/' + draftId + '/submit')
      .set(as(owner))
      .expect(200);
    expect(
      await prisma.investmentOpportunity.findUniqueOrThrow({
        where: { id: draftId },
      }),
    ).toMatchObject({ status: 'PENDING_REVIEW' });
  });

  it('syncs the Farm Owner dashboard and keeps its active-role requirement', async () => {
    const dash = await http
      .get('/farm-owner/dashboard')
      .set(as(owner))
      .expect(200);
    expect(dash.body.summary).toMatchObject({
      totalFarms: 2,
      totalOpportunities: 1,
    });
    expect(dash.body.opportunityStats.pendingReview).toBe(1);
    await http
      .get('/farm-owner/dashboard')
      .set(as(owner, Role.INVESTOR))
      .expect(403);
    await http
      .get('/farm-owner/dashboard')
      .set(as(investor, Role.FARM_OWNER))
      .expect(403);
  });

  it('edits only the documented fields of an OPEN round over HTTP', async () => {
    // Fixture shortcut: approval itself is covered by the lifecycle suites.
    await prisma.investmentOpportunity.update({
      where: { id: draftId },
      data: { status: 'OPEN', publishedAt: new Date() },
    });
    await http
      .patch('/investment-opportunities/' + draftId)
      .set(as(owner))
      .send({ description: 'Updated while open', termsAndConditions: 'T&C' })
      .expect(200);
    await http
      .patch('/investment-opportunities/' + draftId)
      .set(as(owner))
      .send({ unitPrice: '20000' })
      .expect(400);
    await http
      .patch('/investment-opportunities/' + draftId)
      .set(as(owner))
      .send({})
      .expect(400);
    await http
      .patch('/investment-opportunities/' + draftId)
      .set(as(other))
      .send({ description: 'Hijack' })
      .expect(403);
    const round = await prisma.investmentOpportunity.findUniqueOrThrow({
      where: { id: draftId },
    });
    expect(round).toMatchObject({
      status: 'OPEN',
      description: 'Updated while open',
      termsAndConditions: 'T&C',
    });
    expect(round.unitPrice.toString()).toBe('10000');
  });

  it('enforces the Farm Owner boundary: assigned AND active, own farms only', async () => {
    const patch = { crops: 'Oranges, lemons' };
    // Assigned FARM_OWNER + active FARM_OWNER: allowed.
    await http
      .patch('/farms/' + farmId)
      .set(as(owner))
      .send(patch)
      .expect(200);
    // Assigned FARM_OWNER + active INVESTOR: every owner-scoped write is refused.
    const acting = as(owner, Role.INVESTOR);
    await http
      .post('/farms')
      .set(acting)
      .send({ name: 'Nope', farmType: 'OTHER' })
      .expect(403);
    await http
      .patch('/farms/' + farmId)
      .set(acting)
      .send(patch)
      .expect(403);
    await http
      .delete('/farms/' + farmId)
      .set(acting)
      .expect(403);
    await http
      .post('/farms/' + farmId + '/investment-opportunities')
      .set(acting)
      .send({ title: 'x' })
      .expect(403);
    await http
      .patch('/investment-opportunities/' + draftId)
      .set(acting)
      .send({ description: 'x' })
      .expect(403);
    for (const action of ['submit', 'close', 'cancel'])
      await http
        .post('/investment-opportunities/' + draftId + '/' + action)
        .set(acting)
        .expect(403);
    // Reads of the shared marketplace data stay available in any role.
    await http
      .get('/farms/' + farmId)
      .set(acting)
      .expect(200);
    // No assigned FARM_OWNER (even when claiming it as active): refused.
    await http
      .patch('/farms/' + farmId)
      .set(as(investor))
      .send(patch)
      .expect(403);
    await http
      .post('/farms')
      .set(as(investor))
      .send({ name: 'Nope', farmType: 'OTHER' })
      .expect(403);
    // Another owner's farm: refused.
    await http
      .patch('/farms/' + farmId)
      .set(as(other))
      .send(patch)
      .expect(403);
    await http
      .delete('/farms/' + farmId)
      .set(as(other))
      .expect(403);
    await http
      .patch('/investment-opportunities/' + draftId)
      .set(as(other))
      .send({ description: 'x' })
      .expect(403);
    // Holding ADMIN is not enough to manage another user's farm while acting as
    // FARM_OWNER; acting as ADMIN keeps the existing moderation access.
    await http
      .patch('/farms/' + farmId)
      .set(as(dual))
      .send(patch)
      .expect(403);
    await http
      .patch('/farms/' + farmId)
      .set(as(dual, Role.ADMIN))
      .send(patch)
      .expect(200);
    const stored = await prisma.farm.findUniqueOrThrow({
      where: { id: farmId },
    });
    expect(stored).toMatchObject({ crops: 'Oranges, lemons', deletedAt: null });
    expect(
      await prisma.farm.count({
        where: { name: 'Nope', ownerId: { in: [owner, investor] } },
      }),
    ).toBe(0);
  });

  it('soft-deletes a farm and hides it everywhere', async () => {
    const plain = await http
      .post('/farms')
      .set(as(owner))
      .send({ name: 'Disposable', farmType: 'OTHER' })
      .expect(201);
    await http
      .delete('/farms/' + plain.body.id)
      .set(as(other))
      .expect(403);
    await http
      .delete('/farms/' + plain.body.id)
      .set(as(owner))
      .expect(200);
    await http
      .get('/farms/' + plain.body.id)
      .set(as(owner))
      .expect(404);
    await http
      .patch('/farms/' + plain.body.id)
      .set(as(owner))
      .send({ crops: 'x' })
      .expect(404);
    // The name is reusable after deletion.
    await http
      .post('/farms')
      .set(as(owner))
      .send({ name: 'Disposable', farmType: 'OTHER' })
      .expect(201);
  });
});
