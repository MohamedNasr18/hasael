import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CreateFarmDto } from './create-farm.dto.js';
import { UpdateFarmDto } from './update-farm.dto.js';

describe('farm location DTOs', () => {
  it.each([
    [{}, true],
    [{ latitude: 0, longitude: 0 }, true],
    [{ latitude: -90, longitude: 180 }, true],
    [{ latitude: 29.30212, longitude: 30.84223 }, true],
    [{ latitude: 91, longitude: 31 }, false],
    [{ latitude: 30, longitude: -181 }, false],
    [{ latitude: 30 }, false],
    [{ longitude: 31 }, false],
    // Both null clears an optional location; a half-null pair is invalid.
    [{ latitude: null, longitude: null }, true],
    [{ latitude: null, longitude: 31 }, false],
    [{ latitude: 30, longitude: null }, false],
    [{ latitude: null }, false],
    [{ latitude: '30', longitude: '31' }, false],
  ])('validates both APIs for %j', async (pair, valid) => {
    const create = plainToInstance(CreateFarmDto, {
      name: 'Farm',
      farmType: 'CROPS',
      ...pair,
    });
    const update = plainToInstance(UpdateFarmDto, pair);
    for (const dto of [create, update]) {
      const errors = await validate(dto, {
        whitelist: true,
        forbidNonWhitelisted: true,
      });
      expect(!errors.length).toBe(valid);
    }
  });
});
