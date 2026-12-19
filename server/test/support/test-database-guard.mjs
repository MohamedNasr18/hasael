// Fail-closed guard for every test that writes to PostgreSQL.
//
// A database is accepted only when ALL of these hold:
//   1. its URL was given explicitly (callers read a dedicated env variable,
//      never DATABASE_URL from .env);
//   2. the host is loopback;
//   3. the database name matches the suite's prefix plus random hex;
//   4. it is not the database configured in server/.env (the developer's
//      normal database), nor any URL listed in HASAEL_PROTECTED_DATABASE_URLS;
//   5. the live database carries TEST_DATABASE_MARKER as its comment. Only
//      scripts/prepare-test-database.mjs sets it, and only on a database it
//      has just created, so the name convention alone is never enough.
//
// Plain ESM so the frontend's real-backend browser harnesses share it.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

export const TEST_DATABASE_MARKER = 'hasael:disposable-test-database:v1';

/** Never connectable: the default DATABASE_URL inside test processes. */
export const UNCONFIGURED_DATABASE_URL =
  'postgresql://tests-must-use-a-guarded-database@127.0.0.1:9/refused';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const SERVER_ENV_FILE = fileURLToPath(new URL('../../.env', import.meta.url));

export class TestDatabaseGuardError extends Error {
  constructor(message) {
    super('Refusing to use database for tests: ' + message);
    this.name = 'TestDatabaseGuardError';
  }
}

function coordinates(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new TestDatabaseGuardError('the URL is not valid');
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol))
    throw new TestDatabaseGuardError('only PostgreSQL URLs are supported');
  const host = url.hostname.toLowerCase();
  return {
    host: LOOPBACK.has(host) ? 'loopback' : host,
    loopback: LOOPBACK.has(host),
    port: url.port || '5432',
    database: decodeURIComponent(url.pathname.replace(/^\//, '')),
  };
}

/** DATABASE_URL as written in server/.env, read without touching process.env. */
export function readEnvFileDatabaseUrl(file = SERVER_ENV_FILE) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
  const line = text
    .split(/\r?\n/)
    .find((entry) => /^\s*(?:export\s+)?DATABASE_URL\s*=/.test(entry));
  if (!line) return undefined;
  return line
    .slice(line.indexOf('=') + 1)
    .trim()
    .replace(/^(['"])(.*)\1$/, '$2');
}

export function protectedDatabaseUrls({
  envFile = SERVER_ENV_FILE,
  extra = process.env.HASAEL_PROTECTED_DATABASE_URLS,
} = {}) {
  return [
    readEnvFileDatabaseUrl(envFile),
    ...(extra ?? '').split(/[\s,]+/),
  ].filter(Boolean);
}

/**
 * Synchronous checks (1-4). Returns the parsed coordinates or throws.
 * @param {string | undefined} raw
 * @param {{ prefix: string, protectedUrls?: string[] }} options
 */
export function checkTestDatabaseUrl(raw, { prefix, protectedUrls } = {}) {
  if (!raw)
    throw new TestDatabaseGuardError('no test database URL was configured');
  if (!/^hasael_[a-z0-9_]*_$/.test(prefix ?? ''))
    throw new TestDatabaseGuardError(
      'the suite did not declare a valid database prefix',
    );
  const target = coordinates(raw);
  if (!target.loopback)
    throw new TestDatabaseGuardError('the host is not a loopback address');
  if (!new RegExp('^' + prefix + '[a-f0-9]{16,64}$').test(target.database))
    throw new TestDatabaseGuardError(
      `the database name must be ${prefix} followed by 16-64 lowercase hex characters`,
    );
  for (const other of protectedUrls ?? protectedDatabaseUrls()) {
    let known;
    try {
      known = coordinates(other);
    } catch {
      continue;
    }
    if (
      known.database === target.database &&
      known.port === target.port &&
      (known.host === target.host || known.loopback === target.loopback)
    )
      throw new TestDatabaseGuardError(
        'it is the configured development database (or a protected one)',
      );
  }
  return target;
}

/**
 * All checks (1-5), including the marker on the live database. Run this
 * before constructing any client that writes.
 * @param {string | undefined} raw
 * @param {{ prefix: string, protectedUrls?: string[], query?: (sql: string) => Promise<{ name: string, marker: string | null }> }} options
 * @returns {Promise<string>} the verified URL
 */
export async function verifyTestDatabase(
  raw,
  { prefix, protectedUrls, query } = {},
) {
  const target = checkTestDatabaseUrl(raw, { prefix, protectedUrls });
  const sql =
    "SELECT current_database() AS name, shobj_description(oid, 'pg_database') AS marker " +
    'FROM pg_database WHERE datname = current_database()';
  let row;
  if (query) row = await query(sql);
  else {
    const client = new pg.Client({
      connectionString: raw,
      connectionTimeoutMillis: 5000,
    });
    try {
      await client.connect();
      row = (await client.query(sql)).rows[0];
    } catch (error) {
      throw new TestDatabaseGuardError(
        'the database could not be inspected (' +
          (error?.code ?? 'connection failed') +
          ')',
      );
    } finally {
      await client.end().catch(() => undefined);
    }
  }
  if (row?.name !== target.database)
    throw new TestDatabaseGuardError(
      'the connected database is not the one named in the URL',
    );
  if (row?.marker !== TEST_DATABASE_MARKER)
    throw new TestDatabaseGuardError(
      'it was not created by scripts/prepare-test-database.mjs (missing marker)',
    );
  return raw;
}

/**
 * Reads the suite's dedicated variable and verifies it. Throws when the
 * variable is set but unsafe; callers skip the suite when it is unset.
 */
export function requireTestDatabase(variable, { prefix, ...options }) {
  return verifyTestDatabase(process.env[variable], { prefix, ...options });
}
