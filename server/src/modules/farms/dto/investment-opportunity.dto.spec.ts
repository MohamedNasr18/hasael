import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  PayoutFrequency,
  ReturnBasis,
  ReturnType,
  YieldUnit,
} from '../../../generated/prisma/enums.js';
import { CreateInvestmentOpportunityDto } from './create-investment-opportunity.dto.js';
import { QueryInvestmentOpportunitiesDto } from './query-investment-opportunities.dto.js';
import { RejectInvestmentOpportunityDto } from './reject-investment-opportunity.dto.js';
import { UpdateInvestmentOpportunityDto } from './update-investment-opportunity.dto.js';

const check = (dto: new () => object, body: object) =>
  validate(plainToInstance(dto as never, body));

const validCreate = {
  title: 'Round 1',
  landValue: '1000000.00',
  totalUnits: 100,
  unitPrice: '1000.00',
  returnType: ReturnType.CASH,
};

describe('CreateInvestmentOpportunityDto', () => {
  it('accepts the baseline and trims the title', async () => {
    const instance = plainToInstance(CreateInvestmentOpportunityDto, {
      ...validCreate,
      title: '  Round 1  ',
    });

    expect(await validate(instance)).toHaveLength(0);
    expect(instance.title).toBe('Round 1');
  });

  it('rejects missing baseline fields', async () => {
    expect(await check(CreateInvestmentOpportunityDto, {})).not.toHaveLength(0);
    expect(
      await check(CreateInvestmentOpportunityDto, {
        ...validCreate,
        totalUnits: undefined,
      }),
    ).not.toHaveLength(0);
    expect(
      await check(CreateInvestmentOpportunityDto, {
        ...validCreate,
        returnType: undefined,
      }),
    ).not.toHaveLength(0);
  });

  it('accepts decimal strings and rejects floats or over-precise values', async () => {
    expect(
      await check(CreateInvestmentOpportunityDto, {
        ...validCreate,
        unitPrice: '0.01',
      }),
    ).toHaveLength(0);

    expect(
      await check(CreateInvestmentOpportunityDto, {
        ...validCreate,
        unitPrice: 1000,
      }),
    ).not.toHaveLength(0);
    expect(
      await check(CreateInvestmentOpportunityDto, {
        ...validCreate,
        unitPrice: '1000.001',
      }),
    ).not.toHaveLength(0);
    expect(
      await check(CreateInvestmentOpportunityDto, {
        ...validCreate,
        unitPrice: '0.00',
      }),
    ).not.toHaveLength(0);
    expect(
      await check(CreateInvestmentOpportunityDto, {
        ...validCreate,
        unitPrice: '-5',
      }),
    ).not.toHaveLength(0);
  });

  it('rejects non-positive unit counts', async () => {
    expect(
      await check(CreateInvestmentOpportunityDto, {
        ...validCreate,
        totalUnits: 0,
      }),
    ).not.toHaveLength(0);
    expect(
      await check(CreateInvestmentOpportunityDto, {
        ...validCreate,
        minUnitsPerInvestor: 0,
      }),
    ).not.toHaveLength(0);
  });

  it('only allows EGP as the currency', async () => {
    expect(
      await check(CreateInvestmentOpportunityDto, {
        ...validCreate,
        currency: 'USD',
      }),
    ).not.toHaveLength(0);
    expect(
      await check(CreateInvestmentOpportunityDto, {
        ...validCreate,
        currency: 'EGP',
      }),
    ).toHaveLength(0);
  });

  it('rejects unknown return terms', async () => {
    expect(
      await check(CreateInvestmentOpportunityDto, {
        ...validCreate,
        returnType: 'LAND',
      }),
    ).not.toHaveLength(0);
    expect(
      await check(CreateInvestmentOpportunityDto, {
        ...validCreate,
        returnBasis: 'EQUITY',
      }),
    ).not.toHaveLength(0);
    expect(
      await check(CreateInvestmentOpportunityDto, {
        ...validCreate,
        payoutFrequency: 'WEEKLY',
      }),
    ).not.toHaveLength(0);
    expect(
      await check(CreateInvestmentOpportunityDto, {
        ...validCreate,
        yieldUnit: 'LITRE',
      }),
    ).not.toHaveLength(0);
  });

  it('caps profit share at 100%', async () => {
    expect(
      await check(CreateInvestmentOpportunityDto, {
        ...validCreate,
        profitSharePercentage: '100.00',
        returnBasis: ReturnBasis.PROFIT_SHARE,
        payoutFrequency: PayoutFrequency.AT_HARVEST,
      }),
    ).toHaveLength(0);
    expect(
      await check(CreateInvestmentOpportunityDto, {
        ...validCreate,
        profitSharePercentage: '100.01',
      }),
    ).not.toHaveLength(0);
  });

  it('coerces ISO date strings and rejects invalid dates', async () => {
    const instance = plainToInstance(CreateInvestmentOpportunityDto, {
      ...validCreate,
      startDate: '2026-03-01',
      yieldUnit: YieldUnit.TON,
    });

    expect(await validate(instance)).toHaveLength(0);
    expect(instance.startDate).toBeInstanceOf(Date);

    expect(
      await check(CreateInvestmentOpportunityDto, {
        ...validCreate,
        startDate: 'not-a-date',
      }),
    ).not.toHaveLength(0);
  });

  it('accepts the full crop return set for CROPS', async () => {
    expect(
      await check(CreateInvestmentOpportunityDto, {
        ...validCreate,
        returnType: ReturnType.CROPS,
        cropName: 'Wheat',
        expectedYieldPerUnit: '1.50',
        yieldUnit: YieldUnit.TON,
      }),
    ).toHaveLength(0);
  });
});

describe('UpdateInvestmentOpportunityDto', () => {
  it('accepts an empty body (service rejects it later)', async () => {
    expect(await check(UpdateInvestmentOpportunityDto, {})).toHaveLength(0);
  });

  it('validates provided values', async () => {
    expect(
      await check(UpdateInvestmentOpportunityDto, { unitPrice: '250.00' }),
    ).toHaveLength(0);
    expect(
      await check(UpdateInvestmentOpportunityDto, { unitPrice: 'free' }),
    ).not.toHaveLength(0);
    expect(
      await check(UpdateInvestmentOpportunityDto, { totalUnits: 0 }),
    ).not.toHaveLength(0);
  });
});

describe('RejectInvestmentOpportunityDto', () => {
  it('requires a non-empty trimmed reason', async () => {
    const instance = plainToInstance(RejectInvestmentOpportunityDto, {
      rejectionReason: '  Units are unclear  ',
    });

    expect(await validate(instance)).toHaveLength(0);
    expect(instance.rejectionReason).toBe('Units are unclear');

    expect(
      await check(RejectInvestmentOpportunityDto, { rejectionReason: '   ' }),
    ).not.toHaveLength(0);
    expect(await check(RejectInvestmentOpportunityDto, {})).not.toHaveLength(0);
  });
});

describe('QueryInvestmentOpportunitiesDto', () => {
  it('applies defaults and converts query strings', async () => {
    const defaults = plainToInstance(QueryInvestmentOpportunitiesDto, {});
    expect(await validate(defaults)).toHaveLength(0);
    expect(defaults).toMatchObject({ page: 1, limit: 20 });

    const parsed = plainToInstance(QueryInvestmentOpportunitiesDto, {
      page: '2',
      limit: '50',
    });
    expect(await validate(parsed)).toHaveLength(0);
    expect(parsed).toMatchObject({ page: 2, limit: 50 });
  });

  it('rejects invalid pagination', async () => {
    expect(
      await check(QueryInvestmentOpportunitiesDto, { page: '0' }),
    ).not.toHaveLength(0);
    expect(
      await check(QueryInvestmentOpportunitiesDto, { limit: '101' }),
    ).not.toHaveLength(0);
  });
});

describe('opportunity money precision matches the database columns', () => {
  it('accepts the largest DECIMAL(15,2) and DECIMAL(12,2) values', async () => {
    const body = {
      ...validCreate,
      landValue: '9999999999999.99',
      unitPrice: '9999999999999.99',
      minFundingTarget: '9999999999999.99',
      expectedYieldPerUnit: '9999999999.99',
    };
    expect(await check(CreateInvestmentOpportunityDto, body)).toHaveLength(0);
    expect(await check(UpdateInvestmentOpportunityDto, body)).toHaveLength(0);
  });

  it('rejects values that would overflow the column (previously a 500)', async () => {
    for (const extra of [
      { landValue: '99999999999999' },
      { unitPrice: '999999999999999' },
      { minFundingTarget: '10000000000000' },
      { expectedYieldPerUnit: '99999999999' },
    ]) {
      expect(
        await check(CreateInvestmentOpportunityDto, {
          ...validCreate,
          ...extra,
        }),
      ).not.toHaveLength(0);
      expect(
        await check(UpdateInvestmentOpportunityDto, extra),
      ).not.toHaveLength(0);
    }
  });
});
