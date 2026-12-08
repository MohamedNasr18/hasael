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
  field: string;
  maxLength: number;
}

const cases: DtoCase[] = [
  {
    label: 'investor',
    dto: UpdateInvestorProfileDto,
    field: 'investmentExperience',
    maxLength: 200,
  },
  {
    label: 'farm owner',
    dto: UpdateFarmOwnerProfileDto,
    field: 'agriculturalExperience',
    maxLength: 200,
  },
  {
    label: 'service provider',
    dto: UpdateServiceProviderProfileDto,
    field: 'businessName',
    maxLength: 100,
  },
];

const check = (dto: new () => object, body: object) =>
  validate(plainToInstance(dto as any, body));

describe.each(cases)('$label profile DTO', (c) => {
  it('accepts an empty body (all fields optional)', async () => {
    expect(await check(c.dto, {})).toHaveLength(0);
  });

  it('accepts a valid value and trims surrounding spaces', async () => {
    const instance = plainToInstance(c.dto as any, {
      [c.field]: '  value  ',
    });

    expect(await validate(instance)).toHaveLength(0);
    expect((instance as Record<string, unknown>)[c.field]).toBe('value');
  });

  it('rejects null', async () => {
    expect(await check(c.dto, { [c.field]: null })).not.toHaveLength(0);
  });

  it('rejects empty or whitespace-only values', async () => {
    expect(await check(c.dto, { [c.field]: '   ' })).not.toHaveLength(0);
  });

  it('rejects non-string values', async () => {
    expect(await check(c.dto, { [c.field]: 123 })).not.toHaveLength(0);
  });

  it('rejects values longer than the allowed length', async () => {
    expect(
      await check(c.dto, { [c.field]: 'a'.repeat(c.maxLength + 1) }),
    ).not.toHaveLength(0);
  });
});
