import {
  Injectable,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  gallerySelect,
  galleryOrder,
  publicGallery,
} from './farm-image-gallery.js';
import type { CatalogQuery } from './catalog.controller.js';

const published = {
  status: 'OPEN',
  publishedAt: { not: null },
  reviewedAt: { not: null },
} as const;
const Money = Prisma.Decimal.clone({ precision: 36 });

function eligible(
  now: Date,
  committedLimit: Prisma.IntFieldRefInput<'InvestmentOpportunity'>,
): Prisma.InvestmentOpportunityWhereInput {
  return {
    ...published,
    committedUnits: { lt: committedLimit },
    OR: [{ investmentDeadline: null }, { investmentDeadline: { gte: now } }],
  };
}
const select = {
  id: true,
  title: true,
  status: true,
  description: true,
  currency: true,
  totalUnits: true,
  unitPrice: true,
  minUnitsPerInvestor: true,
  committedUnits: true,
  startDate: true,
  endDate: true,
  investmentDeadline: true,
  termsAndConditions: true,
  returnType: true,
  profitSharePercentage: true,
  payoutFrequency: true,
  cropName: true,
  farm: {
    select: {
      name: true,
      city: true,
      country: true,
      farmType: true,
      crops: true,
      sizeInHectares: true,
      photos: {
        select: gallerySelect,
        orderBy: [...galleryOrder],
      },
    },
  },
} satisfies Prisma.InvestmentOpportunitySelect;
type Row = Prisma.InvestmentOpportunityGetPayload<{ select: typeof select }>;

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}
  private present({ farm: { photos, ...farm }, ...item }: Row) {
    const price = new Money(item.unitPrice.toString());
    const total = item.totalUnits;
    const committed = Math.min(total, Math.max(0, item.committedUnits));
    const unitPrice = price.toFixed(2);
    const fundingTarget = price.mul(total).toFixed(2);
    const availableUnits = total - committed;
    const commitmentProgressPercentage =
      total > 0 ? new Money(committed).mul(100).div(total).toFixed(2) : '0.00';
    const images = publicGallery(photos);
    return {
      ...item,
      unitPrice,
      fundingTarget,
      availableUnits,
      commitmentProgressPercentage,
      expectedAnnualReturn: null,
      farm: { ...farm, ...images, imageUrl: images.coverImageUrl },
    };
  }
  private eligibility() {
    return eligible(
      new Date(),
      this.prisma.investmentOpportunity.fields.totalUnits,
    );
  }
  async detail(id: string) {
    const row = await this.prisma.investmentOpportunity.findFirst({
      where: { ...this.eligibility(), farm: { deletedAt: null }, id },
      select: { ...select, maxUnitsPerInvestor: true },
    });
    if (!row) throw new NotFoundException();
    const { maxUnitsPerInvestor, ...opportunity } = row;
    return { ...this.present(opportunity), maxUnitsPerInvestor };
  }
  async list({
    q,
    category,
    location,
    minArea,
    maxArea,
    minReturn,
    maxReturn,
    sort,
    page,
    pageSize,
  }: CatalogQuery) {
    if (
      (minArea !== undefined && maxArea !== undefined && minArea > maxArea) ||
      (minReturn !== undefined &&
        maxReturn !== undefined &&
        minReturn > maxReturn)
    )
      throw new BadRequestException('Invalid catalog range');
    const farm: Prisma.FarmWhereInput = { deletedAt: null };
    if (category) farm.farmType = { in: category };
    if (location)
      farm.OR = [
        { city: { in: location } },
        { city: null, country: { in: location } },
        { city: '', country: { in: location } },
      ];
    if (minArea !== undefined || maxArea !== undefined)
      farm.sizeInHectares = { gte: minArea, lte: maxArea };
    const eligibleRound = this.eligibility();
    const where: Prisma.InvestmentOpportunityWhereInput = {
      ...eligibleRound,
      farm,
    };
    // No expected annual return column. Unknown returns never match a numeric range and tie when sorted.
    if (minReturn !== undefined || maxReturn !== undefined)
      where.id = { in: [] };
    if (q?.trim())
      where.AND = q
        .trim()
        .split(/\s+/)
        .map((token) => {
          const match = {
            contains: token.replace(/[\\%_]/g, '\\$&'),
            mode: 'insensitive',
          } as const;
          return {
            OR: [
              { title: match },
              { description: match },
              { cropName: match },
              {
                farm: {
                  OR: [
                    { name: match },
                    { crops: match },
                    { city: match },
                    { country: match },
                  ],
                },
              },
            ],
          };
        });
    const orderBy: Prisma.InvestmentOpportunityOrderByWithRelationInput[] = [
      { publishedAt: 'desc' },
      { id: 'asc' },
    ];
    if (sort === 'area-asc' || sort === 'area-desc')
      orderBy.unshift({
        farm: {
          sizeInHectares: {
            sort: sort === 'area-asc' ? 'asc' : 'desc',
            nulls: 'last',
          },
        },
      });
    const [rows, totalItems, farms] = await this.prisma.$transaction(
      [
        this.prisma.investmentOpportunity.findMany({
          where,
          select,
          orderBy,
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        this.prisma.investmentOpportunity.count({ where }),
        this.prisma.farm.findMany({
          where: {
            deletedAt: null,
            investmentOpportunities: { some: eligibleRound },
          },
          select: { farmType: true, city: true, country: true },
          distinct: ['farmType', 'city', 'country'],
        }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    const categories = [...new Set(farms.map((f) => f.farmType))].sort();
    const locations = [
      ...new Set(farms.flatMap((f) => f.city || f.country || [])),
    ].sort();
    return {
      items: rows.map((row) => this.present(row)),
      page,
      pageSize,
      totalItems,
      categories,
      locations,
    };
  }
}
