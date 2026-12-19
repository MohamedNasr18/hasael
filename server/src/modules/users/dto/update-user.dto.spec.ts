import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateUserDto } from './update-user.dto.js';

const check = (body: object) => validate(plainToInstance(UpdateUserDto, body));

describe('UpdateUserDto', () => {
  it('accepts an empty body (all fields optional)', async () => {
    expect(await check({})).toHaveLength(0);
  });

  it('accepts a valid fullName and trims spaces', async () => {
    const dto = plainToInstance(UpdateUserDto, {
      fullName: '  Ali Mohamed  ',
    });

    expect(await validate(dto)).toHaveLength(0);
    expect(dto.fullName).toBe('Ali Mohamed');
  });

  it('accepts normalized and cleared phone values, and rejects invalid formats', async () => {
    const dto = plainToInstance(UpdateUserDto, { phone: '  +201234567890 ' });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.phone).toBe('+201234567890');
    expect(await check({ phone: null })).toHaveLength(0);
    expect(await check({ phone: 'invalid' })).not.toHaveLength(0);
  });

  it('rejects null', async () => {
    expect(await check({ fullName: null })).not.toHaveLength(0);
  });

  it('rejects empty or whitespace-only names', async () => {
    expect(await check({ fullName: '   ' })).not.toHaveLength(0);
  });

  it('rejects names longer than 50 characters', async () => {
    expect(await check({ fullName: 'a'.repeat(51) })).not.toHaveLength(0);
  });

  it('rejects non-string values', async () => {
    expect(await check({ fullName: 123 })).not.toHaveLength(0);
  });
});
