const UNIT_MS: Record<string, number> = {
  ms: 1,
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
};

/**
 * Parses a duration such as "15m", "7d", "1h" or a number of seconds into
 * milliseconds. Returns the fallback for missing or invalid values.
 */
export function parseDurationMs(
  value: string | number | undefined | null,
  fallbackMs: number,
): number {
  if (value === undefined || value === null || value === '') {
    return fallbackMs;
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value * 1_000 : fallbackMs;
  }

  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d|w)?$/i.exec(value.trim());
  if (!match) {
    return fallbackMs;
  }

  const amount = Number(match[1]);
  const unit = (match[2] ?? 's').toLowerCase();
  const factor = UNIT_MS[unit];

  if (!factor || !Number.isFinite(amount) || amount <= 0) {
    return fallbackMs;
  }

  return Math.floor(amount * factor);
}
