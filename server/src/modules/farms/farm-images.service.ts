import type {} from 'multer';
import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  StreamableFile,
} from '@nestjs/common';
import { BackgroundWork } from '../../common/lifecycle/background-work.js';
import { describeError } from '../../common/utils/log-safety.js';
import sharp from 'sharp';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';
import { CloudinaryService } from './cloudinary.service.js';
function limit(key: string, fallback: number, max: number) {
  const n = Number(process.env[key]);
  return Number.isInteger(n) && n > 0 && n <= max ? n : fallback;
}
export const maxPhotos = limit('FARM_MAX_IMAGES', 10, 30);
export const maxBytes = limit('FARM_MAX_IMAGE_BYTES', 5242880, 20971520);
export const photoSelect = {
  id: true,
  isCover: true,
  width: true,
  height: true,
  format: true,
  bytes: true,
  sortOrder: true,
} as const;
export async function decodePhoto(file: Express.Multer.File) {
  try {
    const input = sharp(file.buffer, {
      limitInputPixels: 24000000,
      failOn: 'warning',
    });
    const { format, pages } = await input.metadata();
    if (
      !['jpeg', 'png', 'webp'].includes(format) ||
      file.mimetype !== 'image/' + format ||
      (pages ?? 1) > 1
    )
      throw Error();
    return await input
      .rotate()
      .resize(3200, 3200, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 88 })
      .toBuffer();
  } catch {
    throw new BadRequestException(
      'Invalid image. Use a still JPEG, PNG or WebP up to 24 megapixels.',
    );
  }
}

@Injectable()
export class FarmImagesService {
  constructor(
    private db: PrismaService,
    private cloud: CloudinaryService,
    @Optional() private readonly work?: BackgroundWork,
  ) {}
  private readonly logger = new Logger(FarmImagesService.name);
  private timer?: NodeJS.Timeout;
  onModuleInit() {
    this.timer = setInterval(() => void this.runCleanup(), 60000);
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  private async runCleanup() {
    const cleanup = () =>
      this.retryCleanup().catch((error: unknown) => {
        // An unconfigured Cloudinary is reported where uploads are attempted.
        if (!(error instanceof ServiceUnavailableException))
          this.logger.warn(`Photo cleanup retry failed: ${describeError(error)}`);
      });
    if (this.work) await this.work.run(cleanup);
    else await cleanup();
  }
  private async retryCleanup() {
    this.cloud.ensureConfigured();
    const jobs = await this.db.photoCleanup.findMany({
      where: { due: { lte: new Date() } },
      take: 20,
      orderBy: { due: 'asc' },
    });
    for (const job of jobs) await this.cleanup(job.publicId);
  }
  private async cleanup(publicId: string) {
    try {
      await this.cloud.destroy(publicId);
      await this.db.photoCleanup.deleteMany({ where: { publicId } });
    } catch {
      /* Keep the durable job for another attempt. */
      await this.db.photoCleanup
        .updateMany({
          where: { publicId },
          data: { due: new Date(Date.now() + 300000) },
        })
        .catch(() => undefined);
    }
  }
  private async lock(tx: Prisma.TransactionClient, id: string, owner: string) {
    const rows = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM farms WHERE id=${id}::uuid AND "ownerId"=${owner}::uuid AND "deletedAt" IS NULL FOR UPDATE`;
    if (!rows.length) throw new NotFoundException('Farm not found');
  }
  async upload(
    owner: string,
    farmId: string,
    files: Express.Multer.File[],
    cover: boolean,
  ) {
    const farm = await this.db.farm.findFirst({
      where: { id: farmId, ownerId: owner, deletedAt: null },
      select: { _count: { select: { photos: true } } },
    });
    if (!farm) throw new NotFoundException('Farm not found');
    this.cloud.ensureConfigured();
    if (!files?.length || files.length + farm._count.photos > maxPhotos)
      throw new BadRequestException(
        'Select images within the farm limit of ' + maxPhotos,
      );
    const uploaded: (Awaited<ReturnType<CloudinaryService['upload']>> & {
      publicId: string;
    })[] = [];
    const due = new Date(Date.now() + 3600000);
    // Reserve remote IDs before sending bytes, even if a request times out.
    const ids = files.map(
      (_, i) =>
        'hasael/farms/' +
        farmId +
        '/' +
        (cover && i === 0 ? 'cover' : 'gallery') +
        '/' +
        randomUUID(),
    );
    await this.db.photoCleanup.createMany({
      data: ids.map((publicId) => ({ publicId, due })),
    });
    try {
      for (const [i, file] of files.entries()) {
        const buffer = await decodePhoto(file);
        uploaded.push({
          publicId: ids[i],
          ...(await this.cloud.upload(ids[i], buffer)),
        });
      }
      return await this.db.$transaction(async (tx) => {
        await this.lock(tx, farmId, owner);
        const existing = await tx.farmImage.aggregate({
          where: { farmId },
          _count: true,
          _max: { sortOrder: true },
        });
        if (existing._count + files.length > maxPhotos)
          throw new BadRequestException('Farm image limit reached');
        if (cover)
          await tx.farmImage.updateMany({
            where: { farmId, isCover: true },
            data: { isCover: false },
          });
        const rows = [];
        for (const [i, data] of uploaded.entries()) {
          await tx.photoCleanup.delete({ where: { publicId: data.publicId } });
          rows.push(
            await tx.farmImage.create({
              data: {
                ...data,
                farmId,
                sortOrder: (existing._max.sortOrder ?? -1) + 1 + i,
                isCover: i === 0 && (cover || !existing._count),
              },
              select: photoSelect,
            }),
          );
        }
        return rows;
      });
    } catch (error) {
      for (const { publicId } of uploaded) {
        // A lost commit response must never delete a successfully attached photo.
        if (
          await this.db.photoCleanup
            .findUnique({ where: { publicId } })
            .catch(() => null)
        )
          await this.cleanup(publicId);
      }
      throw error;
    }
  }
  async content(owner: string, farmId: string, id: string) {
    const photo = await this.db.farmImage.findFirst({
      where: { id, farmId, farm: { ownerId: owner, deletedAt: null } },
    });
    if (!photo) throw new NotFoundException('Photo not found');
    return new StreamableFile(
      await this.cloud.download(photo),
      { type: 'image/' + photo.format },
    );
  }
  async change(owner: string, farmId: string, id: string, remove: boolean) {
    const publicId = await this.db.$transaction(async (tx) => {
      await this.lock(tx, farmId, owner);
      const photo = await tx.farmImage.findFirst({ where: { id, farmId } });
      if (!photo) throw new NotFoundException('Photo not found');
      if (remove) {
        this.cloud.ensureConfigured();
        await tx.farmImage.delete({ where: { id } });
        if (photo.isCover) {
          const next = await tx.farmImage.findFirst({
            where: { farmId },
            orderBy: { sortOrder: 'asc' },
          });
          if (next)
            await tx.farmImage.update({
              where: { id: next.id },
              data: { isCover: true },
            });
        }
        return photo.publicId;
      }
      await tx.farmImage.updateMany({
        where: { farmId, isCover: true },
        data: { isCover: false },
      });
      await tx.farmImage.update({ where: { id }, data: { isCover: true } });
    });
    if (publicId) await this.cleanup(publicId);
    return { id };
  }
}
