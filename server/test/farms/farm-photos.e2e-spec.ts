import { randomUUID } from 'node:crypto';
import {
  BadGatewayException,
  type ExecutionContext,
  type INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import sharp from 'sharp';
import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { DatabaseModule } from '../../src/database/database.module.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import { PrismaExceptionFilter } from '../../src/common/filters/prisma-exception.filter.js';
import { Role } from '../../src/generated/prisma/enums.js';
import { JwtAuthGuard } from '../../src/modules/auth/guards/jwt-auth.guard.js';
import { CloudinaryService } from '../../src/modules/farms/cloudinary.service.js';
import {
  maxBytes,
  maxPhotos,
} from '../../src/modules/farms/farm-images.service.js';
import { FarmsModule } from '../../src/modules/farms/farms.module.js';
import { requireTestDatabase } from '../support/test-database-guard.mjs';

const testDb = process.env.HASAEL_FARM_TEST_DATABASE_URL;

/**
 * Cloudinary readiness without Cloudinary: the provider is replaced by an
 * in-memory stub, so these tests never contact a live account. Everything
 * else (multer limits, decoding, guards, Prisma, transactions) is real.
 */
describe.skipIf(!testDb)(
  'Farm photos (stubbed Cloudinary, disposable PostgreSQL)',
  () => {
    let app: INestApplication;
    let prisma: PrismaService;
    let http: ReturnType<typeof request>;
    const owner = randomUUID();
    let png: Buffer;
    const stored = new Set<string>();
    const cloud = {
      isPublicImage: () => false,
      ensureConfigured: vi.fn(),
      upload: vi.fn(),
      destroy: vi.fn(),
      download: vi.fn(),
    };
    const as = { 'x-test-user': owner, 'x-test-role': Role.FARM_OWNER };

    const newFarm = async () =>
      (
        await http
          .post('/farms')
          .set(as)
          .send({
            name: 'Photos ' + randomUUID().slice(0, 8),
            farmType: 'OTHER',
          })
          .expect(201)
      ).body.id as string;
    const photosOf = (farmId: string) =>
      prisma.farmImage.findMany({
        where: { farmId },
        orderBy: { sortOrder: 'asc' },
      });
    const jobsOf = (farmId: string) =>
      prisma.photoCleanup.findMany({
        where: { publicId: { startsWith: 'hasael/farms/' + farmId + '/' } },
      });
    const post = (farmId: string, count = 1, query = '') => {
      let req = http.post('/farms/' + farmId + '/images' + query).set(as);
      for (let i = 0; i < count; i++)
        req = req.attach('images', png, 'farm' + i + '.png');
      return req;
    };

    beforeAll(async () => {
      vi.stubEnv(
        'DATABASE_URL',
        await requireTestDatabase('HASAEL_FARM_TEST_DATABASE_URL', {
          prefix: 'hasael_farm_test_',
        }),
      );
      const module = await Test.createTestingModule({
        imports: [DatabaseModule, FarmsModule],
      })
        .overrideProvider(CloudinaryService)
        .useValue(cloud)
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
      await prisma.user.create({
        data: {
          id: owner,
          email: owner + '@example.test',
          fullName: 'Photo fixture',
          roles: { create: [{ role: Role.FARM_OWNER }] },
        },
      });
      png = await sharp({
        create: { width: 4, height: 4, channels: 3, background: 'green' },
      })
        .png()
        .toBuffer();
    });

    beforeEach(() => {
      vi.clearAllMocks();
      cloud.ensureConfigured.mockReturnValue(undefined);
      cloud.upload.mockImplementation((publicId: string) => {
        stored.add(publicId);
        return Promise.resolve({
          secureUrl: 'https://example.test/' + publicId + '.webp',
          format: 'webp',
          bytes: 40,
          width: 4,
          height: 4,
        });
      });
      cloud.destroy.mockImplementation((publicId: string) => {
        stored.delete(publicId);
        return Promise.resolve();
      });
      cloud.download.mockResolvedValue(Buffer.from('webp-bytes'));
    });

    afterAll(async () => {
      vi.unstubAllEnvs();
      if (prisma) {
        const farms = await prisma.farm.findMany({
          where: { ownerId: owner },
          select: { id: true },
        });
        for (const { id } of farms)
          await prisma.photoCleanup.deleteMany({
            where: { publicId: { startsWith: 'hasael/farms/' + id + '/' } },
          });
        await prisma.user.deleteMany({ where: { id: owner } });
      }
      await app?.close();
    });

    it('uploads, never exposes storage identifiers and keeps one cover', async () => {
      const farmId = await newFarm();
      const first = await post(farmId, 2).expect(201);
      expect(first.body).toHaveLength(2);
      for (const photo of first.body) {
        expect(photo).not.toHaveProperty('publicId');
        expect(photo).not.toHaveProperty('secureUrl');
      }
      expect(first.body.map((p: { isCover: boolean }) => p.isCover)).toEqual([
        true,
        false,
      ]);
      // A later upload with ?cover=true replaces the cover; without it, it does not.
      await post(farmId).expect(201);
      const covered = await post(farmId, 1, '?cover=true').expect(201);
      const rows = await photosOf(farmId);
      expect(rows).toHaveLength(4);
      expect(rows.filter((p) => p.isCover).map((p) => p.id)).toEqual([
        covered.body[0].id,
      ]);
      expect(rows.map((p) => p.sortOrder)).toEqual([0, 1, 2, 3]);
      expect(rows[3].publicId).toMatch(
        new RegExp('^hasael/farms/' + farmId + '/cover/'),
      );
      // Every reserved cleanup job is released on success.
      expect(await jobsOf(farmId)).toEqual([]);
      expect(cloud.upload).toHaveBeenCalledTimes(4);
      // The uploaded bytes are re-encoded, not forwarded as received.
      const sent = cloud.upload.mock.calls[0][1] as Buffer;
      expect((await sharp(sent).metadata()).format).toBe('webp');
    });

    it('changes and removes the cover over HTTP, promoting the next photo', async () => {
      const farmId = await newFarm();
      const [a, b, c] = (await post(farmId, 3).expect(201)).body as {
        id: string;
      }[];
      await http
        .patch('/farms/' + farmId + '/images/' + c.id + '/cover')
        .set(as)
        .expect(200);
      expect(
        (await photosOf(farmId)).filter((p) => p.isCover).map((p) => p.id),
      ).toEqual([c.id]);
      await http
        .delete('/farms/' + farmId + '/images/' + c.id)
        .set(as)
        .expect(200);
      const left = await photosOf(farmId);
      expect(left.map((p) => [p.id, p.isCover])).toEqual([
        [a.id, true],
        [b.id, false],
      ]);
      expect(cloud.destroy).toHaveBeenCalledOnce();
      expect(await jobsOf(farmId)).toEqual([]);
      // Owner-only photo content, never cached.
      const content = await http
        .get('/farms/' + farmId + '/images/' + a.id)
        .set(as)
        .expect(200);
      expect(content.headers['cache-control']).toBe('private, no-store');
      expect(content.headers['content-type']).toMatch(/^image\/webp/);
    });

    it('rejects files over the size limit before contacting storage', async () => {
      const farmId = await newFarm();
      await http
        .post('/farms/' + farmId + '/images')
        .set(as)
        .attach('images', Buffer.alloc(maxBytes + 1), 'big.png')
        .expect(413);
      expect(cloud.upload).not.toHaveBeenCalled();
      expect(await photosOf(farmId)).toEqual([]);
      expect(await jobsOf(farmId)).toEqual([]);
    });

    it('rejects more files than the limit in one request', async () => {
      const farmId = await newFarm();
      const res = await post(farmId, maxPhotos + 1);
      expect([400, 413]).toContain(res.status);
      expect(cloud.upload).not.toHaveBeenCalled();
      expect(await photosOf(farmId)).toEqual([]);
    });

    it('counts existing photos toward the limit', async () => {
      const farmId = await newFarm();
      await post(farmId, maxPhotos - 1).expect(201);
      cloud.upload.mockClear();
      const res = await post(farmId, 2).expect(400);
      expect(res.body.message).toMatch(String(maxPhotos));
      expect(cloud.upload).not.toHaveBeenCalled();
      await post(farmId, 1).expect(201);
      await post(farmId, 1).expect(400);
      expect(await photosOf(farmId)).toHaveLength(maxPhotos);
    });

    it('rejects a missing file, a non-image and a mismatched type', async () => {
      const farmId = await newFarm();
      await http
        .post('/farms/' + farmId + '/images')
        .set(as)
        .expect(400);
      await http
        .post('/farms/' + farmId + '/images')
        .set(as)
        .attach('images', Buffer.from('not an image'), {
          filename: 'x.png',
          contentType: 'image/png',
        })
        .expect(400);
      await http
        .post('/farms/' + farmId + '/images')
        .set(as)
        .attach('images', png, {
          filename: 'x.jpg',
          contentType: 'image/jpeg',
        })
        .expect(400);
      const svg = Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>',
      );
      await http
        .post('/farms/' + farmId + '/images')
        .set(as)
        .attach('images', svg, {
          filename: 'x.svg',
          contentType: 'image/svg+xml',
        })
        .expect(400);
      // An unexpected field name is refused by multer.
      await http
        .post('/farms/' + farmId + '/images')
        .set(as)
        .attach('photo', png, 'farm.png')
        .expect(400);
      expect(cloud.upload).not.toHaveBeenCalled();
      expect(await photosOf(farmId)).toEqual([]);
      // Reserved IDs never reached storage; their jobs are harmless and retried.
      for (const job of await jobsOf(farmId))
        expect(stored.has(job.publicId)).toBe(false);
    });

    it('deletes already-uploaded files when a later upload fails', async () => {
      const farmId = await newFarm();
      cloud.upload
        .mockImplementationOnce((publicId: string) => {
          stored.add(publicId);
          return Promise.resolve({
            secureUrl: 'https://example.test/' + publicId + '.webp',
            format: 'webp',
            bytes: 40,
            width: 4,
            height: 4,
          });
        })
        .mockRejectedValueOnce(
          new BadGatewayException('Cloudinary upload failed'),
        );
      await post(farmId, 2).expect(502);
      const firstId = cloud.upload.mock.calls[0][0] as string;
      expect(cloud.destroy).toHaveBeenCalledWith(firstId);
      expect(stored.has(firstId)).toBe(false);
      expect(await photosOf(farmId)).toEqual([]);
      expect(
        (await jobsOf(farmId)).some((job) => job.publicId === firstId),
      ).toBe(false);
    });

    it('cleans up uploaded files when persistence fails after upload', async () => {
      const farmId = await newFarm();
      // The farm is deleted while the bytes are in flight, so the transaction
      // that attaches them must fail and the remote files must be removed.
      cloud.upload.mockImplementation(async (publicId: string) => {
        stored.add(publicId);
        await prisma.farm.update({
          where: { id: farmId },
          data: { deletedAt: new Date() },
        });
        return {
          secureUrl: 'https://example.test/' + publicId + '.webp',
          format: 'webp',
          bytes: 40,
          width: 4,
          height: 4,
        };
      });
      await post(farmId, 2).expect(404);
      const ids = cloud.upload.mock.calls.map((call) => call[0] as string);
      expect(ids).toHaveLength(2);
      for (const id of ids) {
        expect(cloud.destroy).toHaveBeenCalledWith(id);
        expect(stored.has(id)).toBe(false);
      }
      expect(await photosOf(farmId)).toEqual([]);
      expect(await jobsOf(farmId)).toEqual([]);
    });

    it('keeps a durable cleanup job when remote deletion fails', async () => {
      const farmId = await newFarm();
      const [photo] = (await post(farmId).expect(201)).body as { id: string }[];
      const { publicId } = await prisma.farmImage.findUniqueOrThrow({
        where: { id: photo.id },
      });
      cloud.destroy.mockRejectedValueOnce(
        new BadGatewayException('Cloudinary deletion failed'),
      );
      const before = Date.now();
      await http
        .delete('/farms/' + farmId + '/images/' + photo.id)
        .set(as)
        .expect(200);
      expect(await photosOf(farmId)).toEqual([]);
      const [job] = await jobsOf(farmId);
      expect(job.publicId).toBe(publicId);
      expect(job.due.getTime()).toBeGreaterThanOrEqual(before + 240000);
    });

    it('refuses uploads and removal before any change when storage is not configured', async () => {
      const farmId = await newFarm();
      const [photo] = (await post(farmId).expect(201)).body as { id: string }[];
      vi.clearAllMocks();
      const unconfigured = new CloudinaryService();
      cloud.ensureConfigured.mockImplementation(() =>
        unconfigured.ensureConfigured(),
      );
      vi.stubEnv('CLOUDINARY_CLOUD_NAME', ' ');
      vi.stubEnv('CLOUDINARY_API_KEY', ' ');
      vi.stubEnv('CLOUDINARY_API_SECRET', ' ');
      try {
        const res = await post(farmId).expect(503);
        expect(res.body.message).toMatch(/Cloudinary is not configured/);
        await http
          .delete('/farms/' + farmId + '/images/' + photo.id)
          .set(as)
          .expect(503);
      } finally {
        vi.unstubAllEnvs();
        vi.stubEnv(
          'DATABASE_URL',
          await requireTestDatabase('HASAEL_FARM_TEST_DATABASE_URL', {
            prefix: 'hasael_farm_test_',
          }),
        );
      }
      expect(cloud.upload).not.toHaveBeenCalled();
      expect(cloud.destroy).not.toHaveBeenCalled();
      expect((await photosOf(farmId)).map((p) => p.id)).toEqual([photo.id]);
      expect(await jobsOf(farmId)).toEqual([]);
    });
  },
);
