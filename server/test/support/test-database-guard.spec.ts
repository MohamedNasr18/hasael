import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TEST_DATABASE_MARKER,
  TestDatabaseGuardError,
  UNCONFIGURED_DATABASE_URL,
  checkTestDatabaseUrl,
  protectedDatabaseUrls,
  readEnvFileDatabaseUrl,
  requireTestDatabase,
  verifyTestDatabase,
} from './test-database-guard.mjs';

const prefix = 'hasael_farm_test_';
const hex = '0123456789abcdef0123456789abcdef';
const good = `postgresql://farmtest@127.0.0.1:56791/${prefix}${hex}`;
const none: string[] = [];
const marked = (name = prefix + hex) =>
  vi.fn().mockResolvedValue({ name, marker: TEST_DATABASE_MARKER });

afterEach(() => vi.unstubAllEnvs());

describe('test database guard: URL checks', () => {
  it('accepts an explicit loopback database with the suite prefix', () => {
    for (const host of ['127.0.0.1', 'localhost', '[::1]'])
      expect(
        checkTestDatabaseUrl(good.replace('127.0.0.1', host), {
          prefix,
          protectedUrls: none,
        }),
      ).toMatchObject({ database: prefix + hex, loopback: true });
  });

  it.each([
    ['missing URL', undefined],
    ['empty URL', ''],
    ['garbage', 'not a url'],
    ['other protocol', good.replace('postgresql:', 'mysql:')],
    ['remote host', good.replace('127.0.0.1', 'db.example.com')],
    ['private network host', good.replace('127.0.0.1', '10.0.0.5')],
    ['development name', 'postgresql://postgres@localhost:5432/hasael'],
    ['other suite prefix', good.replace('farm_test', 'catalog_test')],
    ['short suffix', `postgresql://u@127.0.0.1/${prefix}abc123`],
    ['upper-case suffix', good.replace(hex, hex.toUpperCase())],
    ['suffix plus text', good + '_copy'],
    ['sentinel', UNCONFIGURED_DATABASE_URL],
  ])('rejects %s', (_, url) => {
    expect(() =>
      checkTestDatabaseUrl(url, { prefix, protectedUrls: none }),
    ).toThrow(TestDatabaseGuardError);
  });

  it('rejects a missing or malformed suite prefix', () => {
    for (const bad of ['', 'farm_test_', 'hasael', 'hasael_farm_test'])
      expect(() => checkTestDatabaseUrl(good, { prefix: bad })).toThrow(
        /valid database prefix/,
      );
  });

  it('rejects the configured development database even if it looks disposable', () => {
    for (const protectedUrl of [
      good,
      good.replace('127.0.0.1', 'localhost'),
      `postgres://other:secret@[::1]:56791/${prefix}${hex}`,
    ])
      expect(() =>
        checkTestDatabaseUrl(good, { prefix, protectedUrls: [protectedUrl] }),
      ).toThrow(/development database/);
    // Same name on another port is a different database.
    expect(
      checkTestDatabaseUrl(good, {
        prefix,
        protectedUrls: [good.replace('56791', '5432')],
      }).database,
    ).toBe(prefix + hex);
  });

  it('reads DATABASE_URL from the server .env file without loading it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'guard-'));
    try {
      const file = join(dir, '.env');
      writeFileSync(
        file,
        `# comment\nPORT=3000\nexport DATABASE_URL="${good}"\nOTHER=1\n`,
      );
      expect(readEnvFileDatabaseUrl(file)).toBe(good);
      expect(protectedDatabaseUrls({ envFile: file, extra: 'a, b' })).toEqual([
        good,
        'a',
        'b',
      ]);
      expect(() => checkTestDatabaseUrl(good, { prefix })).not.toThrow();
      expect(readEnvFileDatabaseUrl(join(dir, 'missing'))).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('protects URLs listed in HASAEL_PROTECTED_DATABASE_URLS', () => {
    vi.stubEnv('HASAEL_PROTECTED_DATABASE_URLS', 'x ' + good);
    expect(() => checkTestDatabaseUrl(good, { prefix })).toThrow(
      /development database/,
    );
  });
});

describe('test database guard: live marker', () => {
  it('accepts only a database carrying the marker under its own name', async () => {
    await expect(
      verifyTestDatabase(good, {
        prefix,
        protectedUrls: none,
        query: marked(),
      }),
    ).resolves.toBe(good);
    for (const row of [
      { name: prefix + hex, marker: null },
      { name: prefix + hex, marker: 'hasael' },
      { name: 'hasael', marker: TEST_DATABASE_MARKER },
    ])
      await expect(
        verifyTestDatabase(good, {
          prefix,
          protectedUrls: none,
          query: vi.fn().mockResolvedValue(row),
        }),
      ).rejects.toThrow(TestDatabaseGuardError);
  });

  it('never queries a database that fails the URL checks', async () => {
    const query = marked('hasael');
    await expect(
      verifyTestDatabase('postgresql://postgres@localhost:5432/hasael', {
        prefix,
        query,
      }),
    ).rejects.toThrow(TestDatabaseGuardError);
    expect(query).not.toHaveBeenCalled();
  });

  it('fails closed when the database cannot be reached', async () => {
    await expect(
      verifyTestDatabase(`postgresql://nobody@127.0.0.1:9/${prefix}${hex}`, {
        prefix,
        protectedUrls: none,
      }),
    ).rejects.toThrow(/could not be inspected/);
  });

  it('reads the suite variable explicitly', async () => {
    await expect(
      requireTestDatabase('HASAEL_GUARD_SPEC_UNSET', { prefix }),
    ).rejects.toThrow(/no test database URL/);
    vi.stubEnv('HASAEL_GUARD_SPEC_URL', good);
    await expect(
      requireTestDatabase('HASAEL_GUARD_SPEC_URL', {
        prefix,
        protectedUrls: none,
        query: marked(),
      }),
    ).resolves.toBe(good);
  });

  it('starts every test file with an unconnectable DATABASE_URL', () => {
    expect(process.env.DATABASE_URL).toBe(UNCONFIGURED_DATABASE_URL);
  });
});
