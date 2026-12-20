import { readPaymobSettings } from '../modules/payments/paymob-config.js';

/**
 * Startup configuration checks, run by ConfigModule before the application
 * starts. Values that are supplied are always checked for format. Under
 * NODE_ENV=production (public staging and production) the critical settings
 * and the external services are also required.
 *
 * Errors name variables only, never their values.
 */

type Env = Record<string, unknown>;

/** Integer settings: [minimum, maximum]. Shared with the readers below. */
const INTEGER_SETTINGS: Record<string, readonly [number, number]> = {
  PORT: [1, 65_535],
  TRUST_PROXY_HOPS: [0, 5],
  THROTTLE_TTL_MS: [1, 86_400_000],
  THROTTLE_LIMIT: [1, 1_000_000],
  THROTTLE_AUTH_LIMIT: [1, 1_000_000],
  MAIL_PORT: [1, 65_535],
  PAYMOB_MAX_ATTEMPTS: [1, 5],
  FARM_MAX_IMAGES: [1, 30],
  FARM_MAX_IMAGE_BYTES: [1, 20_971_520],
  DB_POOL_MAX: [1, 100],
  DB_CONNECTION_TIMEOUT_MS: [100, 120_000],
  DB_IDLE_TIMEOUT_MS: [1_000, 3_600_000],
  DB_STATEMENT_TIMEOUT_MS: [1_000, 3_600_000],
  DB_IDLE_IN_TRANSACTION_TIMEOUT_MS: [1_000, 3_600_000],
  RECEIPT_CONCURRENCY: [1, 16],
  RECEIPT_QUEUE_LIMIT: [0, 1_000],
  RECEIPT_QUEUE_TIMEOUT_MS: [100, 600_000],
  RECEIPT_RENDER_TIMEOUT_MS: [1_000, 600_000],
  SHUTDOWN_TIMEOUT_MS: [1_000, 600_000],
};

const DURATION_SETTINGS = [
  'JWT_ACCESS_EXPIRES_IN',
  'PASSWORD_RESET_EXPIRES_IN',
  'INVESTMENT_RESERVATION_WINDOW',
  'INVESTMENT_SWEEP_INTERVAL',
];

const BOOLEAN_SETTINGS = ['MAIL_SECURE', 'ISOLATED_LOCAL_TEST'];

const MIN_JWT_SECRET_LENGTH = 32;

export class EnvironmentValidationError extends Error {
  override name = 'EnvironmentValidationError';
}

const text = (env: Env, key: string) => {
  const value = env[key];
  return value === undefined || value === null ? '' : String(value).trim();
};

/** Reads an integer setting, falling back when unset (validated at startup). */
export function integerSetting(
  key: keyof typeof INTEGER_SETTINGS | string,
  fallback: number,
  env: Env = process.env,
): number {
  const raw = text(env, key);
  const range = INTEGER_SETTINGS[key];
  const value = Number(raw);
  if (!raw || !Number.isInteger(value)) return fallback;
  if (range && (value < range[0] || value > range[1])) return fallback;
  return value;
}

const DURATION = /^\d+(?:\.\d+)?\s*(ms|s|m|h|d|w)?$/i;

function isLocalHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '::1' ||
    /^127\.\d+\.\d+\.\d+$/.test(host)
  );
}

function httpsUrl(value: string) {
  return URL.canParse(value) && new URL(value).protocol === 'https:';
}

export function validateEnvironment(env: Env): Env {
  const problems: string[] = [];
  const problem = (key: string, reason: string) =>
    problems.push(`${key} (${reason})`);
  const production = text(env, 'NODE_ENV') === 'production';

  // Format of supplied values, in every environment.
  for (const [key, [min, max]] of Object.entries(INTEGER_SETTINGS)) {
    const raw = text(env, key);
    if (!raw) continue;
    const value = Number(raw);
    if (!/^-?\d+$/.test(raw) || value < min || value > max)
      problem(key, `must be a whole number from ${min} to ${max}`);
  }
  for (const key of DURATION_SETTINGS) {
    const raw = text(env, key);
    if (raw && (!DURATION.test(raw) || Number.parseFloat(raw) <= 0))
      problem(key, 'must be a positive duration such as 15m or 60s');
  }
  for (const key of BOOLEAN_SETTINGS) {
    const raw = text(env, key);
    if (raw && raw !== 'true' && raw !== 'false')
      problem(key, 'must be true or false');
  }
  const databaseUrl = text(env, 'DATABASE_URL');
  if (
    databaseUrl &&
    (!URL.canParse(databaseUrl) ||
      !['postgres:', 'postgresql:'].includes(new URL(databaseUrl).protocol))
  )
    problem('DATABASE_URL', 'must be a PostgreSQL connection URL');
  const resetUrl = text(env, 'RESET_PASSWORD_URL');
  if (resetUrl && !URL.canParse(resetUrl))
    problem('RESET_PASSWORD_URL', 'must be an absolute URL');
  const origins = text(env, 'CORS_ORIGINS')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  for (const origin of origins) {
    if (!URL.canParse(origin) || new URL(origin).origin !== origin) {
      problem('CORS_ORIGINS', 'each entry must be an origin like https://host');
      break;
    }
  }
  if (text(env, 'MAIL_USER') && !text(env, 'MAIL_PASSWORD'))
    problem('MAIL_PASSWORD', 'is required when MAIL_USER is set');

  if (production) {
    if (!databaseUrl) problem('DATABASE_URL', 'is required');
    const access = text(env, 'JWT_ACCESS_SECRET');
    const refresh = text(env, 'JWT_REFRESH_SECRET');
    for (const [key, value] of [
      ['JWT_ACCESS_SECRET', access],
      ['JWT_REFRESH_SECRET', refresh],
    ] as const) {
      if (value.length < MIN_JWT_SECRET_LENGTH)
        problem(key, `must be at least ${MIN_JWT_SECRET_LENGTH} characters`);
    }
    if (access && access === refresh)
      problem('JWT_REFRESH_SECRET', 'must differ from JWT_ACCESS_SECRET');
    if (!text(env, 'JWT_ACCESS_EXPIRES_IN'))
      problem('JWT_ACCESS_EXPIRES_IN', 'is required');
    if (origins.length === 0) problem('CORS_ORIGINS', 'is required');
    else if (!origins.every(httpsUrl))
      problem('CORS_ORIGINS', 'must use https origins');
    if (!resetUrl) problem('RESET_PASSWORD_URL', 'is required');
    else if (!httpsUrl(resetUrl))
      problem('RESET_PASSWORD_URL', 'must be an https URL');

    // External services. ISOLATED_LOCAL_TEST waives them only for a
    // production-mode run whose public URLs all point at this machine, so it
    // can never weaken a public staging deployment.
    const isolated = text(env, 'ISOLATED_LOCAL_TEST') === 'true';
    const publicUrls = [...origins, resetUrl].filter((url) => URL.canParse(url));
    const local =
      publicUrls.length > 0 &&
      publicUrls.every((url) => isLocalHost(new URL(url).hostname));
    if (isolated && !local)
      problem(
        'ISOLATED_LOCAL_TEST',
        'is only allowed when CORS_ORIGINS and RESET_PASSWORD_URL point at this machine',
      );
    if (!isolated) {
      if (!text(env, 'GOOGLE_CLIENT_ID'))
        problem('GOOGLE_CLIENT_ID', 'is required');
      for (const key of [
        'CLOUDINARY_CLOUD_NAME',
        'CLOUDINARY_API_KEY',
        'CLOUDINARY_API_SECRET',
        'MAIL_HOST',
        'MAIL_FROM',
      ])
        if (!text(env, key)) problem(key, 'is required');
      const paymob = readPaymobSettings(env);
      for (const key of paymob.invalidFields)
        problem(key, 'is missing or not a valid Paymob test-mode value');
      const redirect = text(env, 'PAYMOB_REDIRECTION_URL');
      if (paymob.settings && !httpsUrl(redirect))
        problem('PAYMOB_REDIRECTION_URL', 'must be an https URL');
    }
  }

  if (problems.length > 0)
    throw new EnvironmentValidationError(
      `Invalid environment configuration: ${problems.join('; ')}`,
    );
  return env;
}
