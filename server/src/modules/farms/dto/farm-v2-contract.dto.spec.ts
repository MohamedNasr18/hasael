import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { CreateFarmDto } from './create-farm.dto.js';
import { UpdateFarmDto } from './update-farm.dto.js';
import { farmFields } from './farm-finance.dto.js';

// Same options as the global pipe in src/main.ts.
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});
const run = (metatype: new () => object, value: object) =>
  pipe.transform(value, { type: 'body', metatype });
const messages = async (metatype: new () => object, value: object) => {
  try {
    await run(metatype, value);
    return [];
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return (
      (error as BadRequestException).getResponse() as { message: string[] }
    ).message;
  }
};

// The exact shape the Create Farm form serializes (api.ts createFarm + v2.ts extraFields).
const createFarmFormPayload = {
  name: 'Al Nour Farm',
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
  annualRevenue: '600000',
  currency: 'EGP',
  investmentAvailable: true,
  investment: {
    title: 'Al Nour Farm – 2027',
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
};

const omit = (...keys: (keyof typeof createFarmFormPayload)[]) =>
  Object.fromEntries(
    Object.entries(createFarmFormPayload).filter(
      ([key]) => !keys.includes(key as keyof typeof createFarmFormPayload),
    ),
  );

describe('Farm V2 request contract (global ValidationPipe)', () => {
  it('accepts the full Create Farm form payload that previously returned 400', async () => {
    expect(await messages(CreateFarmDto, createFarmFormPayload)).toEqual([]);
    const dto = (await run(
      CreateFarmDto,
      createFarmFormPayload,
    )) as CreateFarmDto;
    expect(farmFields(dto)).toEqual({
      status: 'Under cultivation',
      crops: 'Oranges, mandarins',
      estimatedValue: '5000000.00',
      landPrice: '4200000',
      annualOperatingCosts: '150000.50',
      annualRevenue: '600000',
      currency: 'EGP',
    });
    expect(dto.latitude).toBe(29.3084);
    expect(dto.investment?.totalUnits).toBe(500);
  });

  it('accepts the Edit Farm form payload', async () => {
    const edit = omit(
      'investmentAvailable',
      'investment',
      'farmType',
      'sizeInHectares',
    );
    expect(await messages(UpdateFarmDto, edit)).toEqual([]);
  });

  it('still forbids unknown and server-controlled properties', async () => {
    for (const extra of [
      { ownerId: '7d0b7a31-5b9b-4b8a-9f7e-1f2b8b0c6a11' },
      { nameKey: 'x' },
      { deletedAt: '2026-01-01' },
      { photos: [] },
      { investmentOpportunities: [] },
    ]) {
      expect(
        await messages(CreateFarmDto, { ...createFarmFormPayload, ...extra }),
      ).toEqual([`property ${Object.keys(extra)[0]} should not exist`]);
    }
    expect(
      await messages(CreateFarmDto, {
        ...createFarmFormPayload,
        investment: { ...createFarmFormPayload.investment, status: 'OPEN' },
      }),
    ).toEqual(['investment.property status should not exist']);
    expect(
      await messages(UpdateFarmDto, { investmentAvailable: true }),
    ).toEqual(['property investmentAvailable should not exist']);
  });

  it('validates money, currency and coordinates', async () => {
    for (const bad of [
      { estimatedValue: '0' },
      { landPrice: '1.111' },
      { annualRevenue: '123456789012345' },
      { annualOperatingCosts: 100 },
      { currency: 'USD' },
      { latitude: 91, longitude: 0 },
      { latitude: '30', longitude: '31' },
      { status: '' },
      { crops: 'x'.repeat(1001) },
    ])
      expect(
        await messages(CreateFarmDto, { ...createFarmFormPayload, ...bad }),
      ).not.toEqual([]);

    // A coordinate is only accepted as part of a complete pair.
    expect(await messages(CreateFarmDto, omit('longitude'))).not.toEqual([]);
  });

  it('requires investment details when investment is enabled', async () => {
    const rest = omit('investment');
    expect(await messages(CreateFarmDto, rest)).not.toEqual([]);
    expect(
      await messages(CreateFarmDto, { ...rest, investment: {} }),
    ).not.toEqual([]);
    expect(
      await messages(CreateFarmDto, { ...rest, investmentAvailable: false }),
    ).toEqual([]);
  });

  it('trims free-text status and crops', async () => {
    const dto = (await run(CreateFarmDto, {
      ...createFarmFormPayload,
      status: '  Fallow  ',
      crops: ' Wheat ',
    })) as CreateFarmDto;
    expect([dto.status, dto.crops]).toEqual(['Fallow', 'Wheat']);
  });

  it('accepts the publish flag and rejects non-booleans', async () => {
    const draft = (await run(CreateFarmDto, {
      ...createFarmFormPayload,
      published: false,
    })) as CreateFarmDto;
    expect(draft.published).toBe(false);
    const submitted = (await run(CreateFarmDto, {
      ...createFarmFormPayload,
      published: true,
    })) as CreateFarmDto;
    expect(submitted.published).toBe(true);
    expect(
      await messages(CreateFarmDto, {
        ...createFarmFormPayload,
        published: 'yes',
      }),
    ).not.toEqual([]);

    const patch = (await run(UpdateFarmDto, {
      published: true,
    })) as UpdateFarmDto;
    expect(patch.published).toBe(true);
  });

  describe('PATCH clearing semantics', () => {
    it('accepts null to clear optional information', async () => {
      const dto = (await run(UpdateFarmDto, {
        description: null,
        estimatedValue: null,
        landPrice: null,
        annualOperatingCosts: null,
        annualRevenue: null,
        latitude: null,
        longitude: null,
      })) as UpdateFarmDto;
      expect(dto.description).toBeNull();
      expect(farmFields(dto)).toEqual({
        estimatedValue: null,
        landPrice: null,
        annualOperatingCosts: null,
        annualRevenue: null,
      });
    });

    it.each([
      'name',
      'farmType',
      'city',
      'address',
      'status',
      'crops',
      'sizeInHectares',
      'country',
      'currency',
      'published',
    ])('rejects null for required or derived field %s', async (field) => {
      expect(await messages(UpdateFarmDto, { [field]: null })).not.toEqual([]);
    });

    it.each([
      'name',
      'description',
      'city',
      'address',
      'status',
      'crops',
      'estimatedValue',
      'landPrice',
    ])(
      'rejects an empty or blank string for %s instead of clearing',
      async (field) => {
        expect(await messages(UpdateFarmDto, { [field]: '' })).not.toEqual([]);
        expect(await messages(UpdateFarmDto, { [field]: '   ' })).not.toEqual(
          [],
        );
      },
    );

    it('treats omitted fields as unchanged', async () => {
      const dto = (await run(UpdateFarmDto, {
        crops: 'Wheat',
      })) as UpdateFarmDto;
      expect(farmFields(dto)).toEqual({ crops: 'Wheat' });
      expect(dto.description).toBeUndefined();
    });
  });
});
