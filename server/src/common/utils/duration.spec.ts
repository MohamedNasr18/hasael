import { describe, expect, it } from 'vitest';

import { parseDurationMs } from './duration.js';

describe('parseDurationMs', () => {
  it('parses common duration units', () => {
    expect(parseDurationMs('15m', 1)).toBe(15 * 60 * 1_000);
    expect(parseDurationMs('7d', 1)).toBe(7 * 24 * 60 * 60 * 1_000);
    expect(parseDurationMs('1h', 1)).toBe(60 * 60 * 1_000);
    expect(parseDurationMs('30s', 1)).toBe(30 * 1_000);
    expect(parseDurationMs('500ms', 1)).toBe(500);
  });

  it('treats bare numbers as seconds', () => {
    expect(parseDurationMs('900', 1)).toBe(900 * 1_000);
    expect(parseDurationMs(900, 1)).toBe(900 * 1_000);
  });

  it('falls back for missing or invalid values', () => {
    expect(parseDurationMs(undefined, 42)).toBe(42);
    expect(parseDurationMs('', 42)).toBe(42);
    expect(parseDurationMs('nope', 42)).toBe(42);
    expect(parseDurationMs('-5m', 42)).toBe(42);
  });
});
