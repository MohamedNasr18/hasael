import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateFarmOwnerProfileDto } from './update-farm-owner-profile.dto.js';
import { UpdateInvestorProfileDto } from './update-investor-profile.dto.js';
import { UpdateServiceProviderProfileDto } from './update-service-provider-profile.dto.js';

interface DtoCase {
  label: string;
  dto: new () => object;
  enumField?: string;
  validEnum?: string;
  arrayField: string;
  validArray: string[];
  stringField: string;
  maxLength: number;
  yearField?: string;
}

const cases: DtoCase[] = [
  {
    label: 'investor',
    dto: UpdateInvestorProfileDto,
    enumField: 'investmentExperience',
    validEnum: 'EXPERIENCED',
    arrayField: 'agriculturalInterests',
    validArray: ['CROPS', 'EXPORT'],
    stringField: 'investmentGoals',
    maxLength: 1000,
  },
  {
    label: 'farm owner',
    dto: UpdateFarmOwnerProfileDto,
    arrayField: 'agriculturalExpertise',
    validArray: ['CROP_FARMING', 'SOIL_SCIENCE'],
    stringField: 'professionalBackground',
    maxLength: 1000,
    yearField: 'yearsOfExperience',
  },
  {
    label: 'service provider',
    dto: UpdateServiceProviderProfileDto,
    arrayField: 'areasOfExpertise',
    validArray: ['SOIL_TESTING', 'LOGISTICS'],
    stringField: 'professionalBackground',
    maxLength: 1000,
    yearField: 'yearsOfExperience',
  },
];

const check = (dto: new () => object, body: object) =>
  validate(plainToInstance(dto as never, body));

describe.each(cases)('$label profile DTO', (c) => {
  it('accepts an empty body (all fields optional)', async () => {
    expect(await check(c.dto, {})).toHaveLength(0);
  });

  it('accepts and trims the common string fields', async () => {
    const instance = plainToInstance(c.dto as never, {
      bio: '  Hello  ',
      country: '  Egypt  ',
      city: '  Cairo  ',
    });

    expect(await validate(instance)).toHaveLength(0);
    expect(instance).toMatchObject({
      bio: 'Hello',
      country: 'Egypt',
      city: 'Cairo',
    });
  });

  it('rejects null common fields', async () => {
    expect(await check(c.dto, { bio: null })).not.toHaveLength(0);
  });

  it('rejects empty or whitespace-only common fields', async () => {
    expect(await check(c.dto, { city: '   ' })).not.toHaveLength(0);
  });

  it('rejects values longer than the allowed length', async () => {
    expect(
      await check(c.dto, { [c.stringField]: 'a'.repeat(c.maxLength + 1) }),
    ).not.toHaveLength(0);
  });

  if (c.enumField) {
    it('accepts a valid enum value', async () => {
      expect(await check(c.dto, { [c.enumField!]: c.validEnum })).toHaveLength(
        0,
      );
    });

    it('rejects an invalid enum value', async () => {
      expect(
        await check(c.dto, { [c.enumField!]: 'NOT_A_REAL_VALUE' }),
      ).not.toHaveLength(0);
    });
  }

  it('accepts an allowed array and trims its values', async () => {
    const instance = plainToInstance(c.dto as never, {
      [c.arrayField]: c.validArray.map((value) => ` ${value} `),
    });

    expect(await validate(instance)).toHaveLength(0);
    expect((instance as Record<string, unknown>)[c.arrayField]).toEqual(
      c.validArray,
    );
  });

  it('rejects an array with a value outside the allowed list', async () => {
    expect(
      await check(c.dto, { [c.arrayField]: [c.validArray[0], 'NOPE'] }),
    ).not.toHaveLength(0);
  });

  it('rejects a non-array value', async () => {
    expect(await check(c.dto, { [c.arrayField]: c.validArray[0] })).not.toHaveLength(
      0,
    );
  });

  if (c.yearField) {
    it('accepts years within range', async () => {
      expect(await check(c.dto, { [c.yearField]: 5 })).toHaveLength(0);
    });

    it('rejects years outside range', async () => {
      expect(await check(c.dto, { [c.yearField]: -1 })).not.toHaveLength(0);
      expect(await check(c.dto, { [c.yearField]: 81 })).not.toHaveLength(0);
    });

    it('rejects non-integer years', async () => {
      expect(await check(c.dto, { [c.yearField]: 1.5 })).not.toHaveLength(0);
    });
  }
});
