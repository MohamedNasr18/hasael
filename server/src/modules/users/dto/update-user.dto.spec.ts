import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateUserDto } from './update-user.dto.js';

const check = (body: object) =>
  validate(plainToInstance(UpdateUserDto, body));

describe('UpdateUserDto', () => {
  it('accepts an empty body (all fields optional)', async () => {
    expect(await check({})).toHaveLength(0);
  });

  it('accepts valid names and trims spaces', async () => {
    const dto = plainToInstance(UpdateUserDto, { firstName: '  Ali  ' });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.firstName).toBe('Ali');
  });

  it('rejects null', async () => {
    expect(await check({ firstName: null })).not.toHaveLength(0);
  });

  it('rejects empty or whitespace-only names', async () => {
    expect(await check({ firstName: '   ' })).not.toHaveLength(0);
  });

  it('rejects names longer than 50 characters', async () => {
    expect(await check({ lastName: 'a'.repeat(51) })).not.toHaveLength(0);
  });

  it('rejects non-string values', async () => {
    expect(await check({ firstName: 123 })).not.toHaveLength(0);
  });
});
