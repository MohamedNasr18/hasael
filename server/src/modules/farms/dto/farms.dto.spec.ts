import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { FarmType } from '../../../generated/prisma/enums.js';
import { CreateFarmDto } from './create-farm.dto.js';
import { QueryFarmsDto } from './query-farms.dto.js';
import { UpdateFarmDto } from './update-farm.dto.js';

const check = (dto: new () => object, body: object) =>
  validate(plainToInstance(dto as never, body));

describe('CreateFarmDto', () => {
  it('accepts the required fields and trims the name', async () => {
    const instance = plainToInstance(CreateFarmDto, {
      name: '  Green Farm  ',
      farmType: 'CROPS',
    });

    expect(await validate(instance)).toHaveLength(0);
    expect(instance.name).toBe('Green Farm');
  });

  it('rejects a missing name or farm type', async () => {
    expect(await check(CreateFarmDto, { farmType: 'CROPS' })).not.toHaveLength(
      0,
    );
    expect(await check(CreateFarmDto, { name: 'Farm' })).not.toHaveLength(0);
  });

  it('rejects an empty name and null optional strings', async () => {
    expect(
      await check(CreateFarmDto, { name: '   ', farmType: 'CROPS' }),
    ).not.toHaveLength(0);
    expect(
      await check(CreateFarmDto, {
        name: 'Farm',
        farmType: 'CROPS',
        description: null,
      }),
    ).not.toHaveLength(0);
  });

  it('rejects an unknown farm type', async () => {
    expect(
      await check(CreateFarmDto, { name: 'Farm', farmType: 'ORCHARDS' }),
    ).not.toHaveLength(0);
  });

  it('accepts a valid size and rejects non-positive or over-precise sizes', async () => {
    expect(
      await check(CreateFarmDto, {
        name: 'Farm',
        farmType: 'MIXED',
        sizeInHectares: 12.5,
      }),
    ).toHaveLength(0);

    expect(
      await check(CreateFarmDto, {
        name: 'Farm',
        farmType: 'MIXED',
        sizeInHectares: 0,
      }),
    ).not.toHaveLength(0);
    expect(
      await check(CreateFarmDto, {
        name: 'Farm',
        farmType: 'MIXED',
        sizeInHectares: 1.234,
      }),
    ).not.toHaveLength(0);
  });

  it('accepts up to 10 image URLs and rejects non-string images', async () => {
    expect(
      await check(CreateFarmDto, {
        name: 'Farm',
        farmType: 'OTHER',
        images: ['https://cdn.example.com/farm.jpg'],
      }),
    ).toHaveLength(0);

    expect(
      await check(CreateFarmDto, {
        name: 'Farm',
        farmType: 'OTHER',
        images: [123],
      }),
    ).not.toHaveLength(0);

    expect(
      await check(CreateFarmDto, {
        name: 'Farm',
        farmType: 'OTHER',
        images: Array.from(
          { length: 11 },
          () => 'https://cdn.example.com/a.jpg',
        ),
      }),
    ).not.toHaveLength(0);
  });
});

describe('UpdateFarmDto', () => {
  it('accepts an empty body (service rejects it later)', async () => {
    expect(await check(UpdateFarmDto, {})).toHaveLength(0);
  });

  it('rejects invalid values when provided', async () => {
    expect(
      await check(UpdateFarmDto, { farmType: 'ORCHARDS' }),
    ).not.toHaveLength(0);
    expect(await check(UpdateFarmDto, { name: '  ' })).not.toHaveLength(0);
    expect(await check(UpdateFarmDto, { sizeInHectares: -5 })).not.toHaveLength(
      0,
    );
  });
});

describe('QueryFarmsDto', () => {
  it('applies the default pagination', async () => {
    const instance = plainToInstance(QueryFarmsDto, {});

    expect(await validate(instance)).toHaveLength(0);
    expect(instance).toMatchObject({ page: 1, limit: 20 });
  });

  it('converts numeric query strings', async () => {
    const instance = plainToInstance(QueryFarmsDto, { page: '2', limit: '50' });

    expect(await validate(instance)).toHaveLength(0);
    expect(instance).toMatchObject({ page: 2, limit: 50 });
  });

  it('rejects invalid pagination', async () => {
    expect(await check(QueryFarmsDto, { page: '0' })).not.toHaveLength(0);
    expect(await check(QueryFarmsDto, { limit: '101' })).not.toHaveLength(0);
    expect(await check(QueryFarmsDto, { page: 'abc' })).not.toHaveLength(0);
  });

  it('validates filters', async () => {
    expect(
      await check(QueryFarmsDto, {
        search: ' green ',
        farmType: FarmType.CROPS,
        ownerId: '11111111-1111-4111-8111-111111111111',
      }),
    ).toHaveLength(0);

    expect(
      await check(QueryFarmsDto, { farmType: 'ORCHARDS' }),
    ).not.toHaveLength(0);
    expect(
      await check(QueryFarmsDto, { ownerId: 'not-a-uuid' }),
    ).not.toHaveLength(0);
    expect(await check(QueryFarmsDto, { search: '   ' })).not.toHaveLength(0);
  });
});
