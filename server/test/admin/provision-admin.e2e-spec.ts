import { randomBytes, randomUUID } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runProvisionAdmin } from '../../src/cli/admin-provisioning.js';
import { PasswordService } from '../../src/modules/auth/services/password.service.js';
import { requireTestDatabase } from '../support/test-database-guard.mjs';

const testDb = process.env.HASAEL_ADMIN_TEST_DATABASE_URL;
const migrationsDir = join(
  import.meta.dirname,
  '..',
  '..',
  'prisma',
  'migrations',
);

/**
 * `npm run provision:admin` end to end on disposable PostgreSQL. The command
 * reads only the env file it is given, so each case writes one pointing at
 * the guarded test database.
 */
describe.skipIf(!testDb)('ADMIN provisioning (disposable PostgreSQL)', () => {
  let url: string;
  let pool: Pool;
  const passwords = new PasswordService();
  const dir = mkdtempSync(join(tmpdir(), 'hasael-admin-provision-'));
  const password = 'Provision-' + randomUUID();

  const envFile = (values: Record<string, string>) => {
    const file = join(dir, randomUUID() + '.env');
    writeFileSync(
      file,
      Object.entries({ NODE_ENV: 'development', DATABASE_URL: url, ...values })
        .map(([key, value]) => `${key}=${value}`)
        .join('\n'),
    );
    return file;
  };

  const run = async (
    values: Record<string, string>,
    options: {
      argv?: string[];
      migrations?: string;
      input?: PassThrough & { isTTY?: boolean };
    } = {},
  ) => {
    let text = '';
    const output = new Writable({
      write(chunk, _encoding, done) {
        text += String(chunk);
        done();
      },
    });
    const code = await runProvisionAdmin({
      argv: options.argv ?? ['--confirm', new URL(url).pathname.slice(1)],
      envFile: envFile(values),
      migrationsDir: options.migrations ?? migrationsDir,
      input: options.input ?? new PassThrough(),
      output,
    });
    expect(text).not.toContain(password);
    return { code, text };
  };

  const account = async (email: string) => {
    const { rows } = await pool.query<{
      id: string;
      passwordHash: string | null;
      fullName: string;
      status: string;
      roles: string[];
    }>(
      `SELECT u.id, u."passwordHash", u."fullName", u.status,
              COALESCE(array_agg(r.role::text ORDER BY r."assignedAt") FILTER (WHERE r.role IS NOT NULL), '{}') AS roles
         FROM users u LEFT JOIN user_roles r ON r."userId" = u.id
        WHERE u.email = $1 GROUP BY u.id`,
      [email],
    );
    return rows[0];
  };

  const newEmail = () => `admin-${randomUUID()}@example.test`;

  beforeAll(async () => {
    url = await requireTestDatabase('HASAEL_ADMIN_TEST_DATABASE_URL', {
      prefix: 'hasael_admin_test_',
    });
    pool = new Pool({ connectionString: url });
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('creates a new ADMIN-only account with a hashed password', async () => {
    const email = newEmail();
    const { code, text } = await run({
      ADMIN_EMAIL: '  ' + email.toUpperCase() + ' ',
      ADMIN_PASSWORD: password,
    });
    expect(code).toBe(0);
    expect(text).toContain('Verified: current_database()');
    expect(text).toContain('Created the ADMIN account ' + email);

    const user = await account(email);
    expect(user.roles).toEqual(['ADMIN']);
    expect(user.status).toBe('ACTIVE');
    expect(user.fullName).toBe('Platform Administrator');
    expect(user.passwordHash).toMatch(/^\$2[aby]\$12\$/);
    expect(user.passwordHash).not.toContain(password);
    expect(await passwords.comparePassword(password, user.passwordHash!)).toBe(
      true,
    );
    expect(
      await passwords.comparePassword(password + 'x', user.passwordHash!),
    ).toBe(false);

    // No public-role profile is created for a platform administrator.
    const profiles = await pool.query(
      `SELECT (SELECT count(*) FROM investor_profiles WHERE "userId" = $1)::int
            + (SELECT count(*) FROM farm_owner_profiles WHERE "userId" = $1)::int
            + (SELECT count(*) FROM service_provider_profiles WHERE "userId" = $1)::int AS n`,
      [user.id],
    );
    expect(profiles.rows[0].n).toBe(0);

    // Running it again changes nothing.
    const again = await run({ ADMIN_EMAIL: email, ADMIN_PASSWORD: password });
    expect(again.code).toBe(0);
    expect(again.text).toContain(
      'already has the ADMIN role. Nothing was changed.',
    );
    expect(await account(email)).toEqual(user);
  });

  it('promotes an existing account and keeps its password, profile and roles', async () => {
    const email = newEmail();
    const existingHash = await passwords.hashPassword(
      'Existing-' + randomUUID(),
    );
    const id = randomUUID();
    await pool.query(
      `INSERT INTO users (id, "fullName", email, "passwordHash", "updatedAt")
       VALUES ($1, 'Existing Owner', $2, $3, now())`,
      [id, email, existingHash],
    );
    await pool.query(
      `INSERT INTO user_roles ("userId", role, "assignedAt") VALUES ($1, 'FARM_OWNER', now() - interval '1 day')`,
      [id],
    );
    await pool.query(
      `INSERT INTO farm_owner_profiles (id, "userId", bio, "updatedAt") VALUES ($1, $2, 'Citrus grower', now())`,
      [randomUUID(), id],
    );
    const before = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
    const profileBefore = await pool.query(
      'SELECT * FROM farm_owner_profiles WHERE "userId" = $1',
      [id],
    );

    const { code, text } = await run({
      ADMIN_EMAIL: email,
      ADMIN_PASSWORD: password,
    });
    expect(code).toBe(0);
    expect(text).toContain(
      'add the ADMIN role to the existing account (current roles: FARM_OWNER)',
    );
    expect(text).toContain('Roles now: FARM_OWNER, ADMIN');
    expect(text).toContain(
      'does NOT match the existing password, which was kept',
    );

    expect((await account(email)).roles).toEqual(['FARM_OWNER', 'ADMIN']);
    expect(
      (await pool.query('SELECT * FROM users WHERE id = $1', [id])).rows,
    ).toEqual(before.rows);
    expect(
      (
        await pool.query(
          'SELECT * FROM farm_owner_profiles WHERE "userId" = $1',
          [id],
        )
      ).rows,
    ).toEqual(profileBefore.rows);

    // Duplicate execution: no second assignment, nothing else touched.
    const again = await run({ ADMIN_EMAIL: email, ADMIN_PASSWORD: password });
    expect(again.text).toContain('already has the ADMIN role');
    const count = await pool.query(
      `SELECT count(*)::int AS n FROM user_roles WHERE "userId" = $1 AND role = 'ADMIN'`,
      [id],
    );
    expect(count.rows[0].n).toBe(1);
  });

  it('refuses to promote a suspended account', async () => {
    const email = newEmail();
    const id = randomUUID();
    await pool.query(
      `INSERT INTO users (id, "fullName", email, status, "updatedAt") VALUES ($1, 'Suspended', $2, 'SUSPENDED', now())`,
      [id, email],
    );
    const { code, text } = await run({
      ADMIN_EMAIL: email,
      ADMIN_PASSWORD: password,
    });
    expect(code).toBe(1);
    expect(text).toContain('The account is SUSPENDED');
    expect((await account(email)).roles).toEqual([]);
  });

  it('rolls the whole change back when a write fails', async () => {
    const promoted = newEmail();
    const id = randomUUID();
    await pool.query(
      `INSERT INTO users (id, "fullName", email, "updatedAt") VALUES ($1, 'Investor', $2, now())`,
      [id, promoted],
    );
    await pool.query(
      `INSERT INTO user_roles ("userId", role) VALUES ($1, 'INVESTOR')`,
      [id],
    );
    await pool.query(`
      CREATE OR REPLACE FUNCTION hasael_test_fail_admin() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.role = 'ADMIN' THEN RAISE EXCEPTION 'injected provisioning failure'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER hasael_test_fail_admin BEFORE INSERT ON user_roles
        FOR EACH ROW EXECUTE FUNCTION hasael_test_fail_admin();
    `);
    try {
      const created = newEmail();
      const first = await run({
        ADMIN_EMAIL: created,
        ADMIN_PASSWORD: password,
      });
      expect(first.code).toBe(1);
      expect(first.text).toContain(
        'The transaction was rolled back; nothing was changed.',
      );
      expect(await account(created)).toBeUndefined();

      const second = await run({
        ADMIN_EMAIL: promoted,
        ADMIN_PASSWORD: password,
      });
      expect(second.code).toBe(1);
      expect((await account(promoted)).roles).toEqual(['INVESTOR']);
    } finally {
      await pool.query(`
        DROP TRIGGER hasael_test_fail_admin ON user_roles;
        DROP FUNCTION hasael_test_fail_admin();
      `);
    }
  });

  it('writes nothing without a matching confirmation', async () => {
    const email = newEmail();
    const wrong = await run(
      { ADMIN_EMAIL: email, ADMIN_PASSWORD: password },
      { argv: ['--confirm', 'some_other_database'] },
    );
    expect(wrong.code).toBe(1);
    expect(wrong.text).toContain('Aborted: not confirmed');

    const unattended = await run(
      { ADMIN_EMAIL: email, ADMIN_PASSWORD: password },
      { argv: [] },
    );
    expect(unattended.code).toBe(1);
    expect(unattended.text).toContain('Confirmation required');

    const input = Object.assign(new PassThrough(), { isTTY: true });
    const typed = run(
      { ADMIN_EMAIL: email, ADMIN_PASSWORD: password },
      { argv: [], input },
    );
    input.end('not-the-name\n');
    expect((await typed).code).toBe(1);
    expect(await account(email)).toBeUndefined();

    const accepted = Object.assign(new PassThrough(), { isTTY: true });
    const ok = run(
      { ADMIN_EMAIL: email, ADMIN_PASSWORD: password },
      { argv: [], input: accepted },
    );
    accepted.end(new URL(url).pathname.slice(1) + '\n');
    expect((await ok).code).toBe(0);
    expect((await account(email)).roles).toEqual(['ADMIN']);
  });

  it('refuses unsafe targets before writing', async () => {
    const email = newEmail();
    const credentials = { ADMIN_EMAIL: email, ADMIN_PASSWORD: password };

    // A database whose schema is behind this branch.
    const behind = join(dir, 'migrations-' + randomUUID());
    cpSync(migrationsDir, behind, { recursive: true });
    mkdirSync(join(behind, '29991231000000_future'));
    writeFileSync(
      join(behind, '29991231000000_future', 'migration.sql'),
      '-- future',
    );
    const stale = await run(credentials, { migrations: behind });
    expect(stale.code).toBe(1);
    expect(stale.text).toContain(
      'missing 1 migration(s) (first: 29991231000000_future)',
    );

    // A database that does not exist on the same server.
    const missing = new URL(url);
    missing.pathname =
      '/hasael_admin_test_missing_' + randomBytes(8).toString('hex');
    const absent = await run({ ...credentials, DATABASE_URL: missing.href });
    expect(absent.code).toBe(1);
    expect(absent.text).toContain('Could not read database');

    // Production and remote targets.
    const production = await run({ ...credentials, NODE_ENV: 'production' });
    expect(production.text).toContain(
      'Refusing to run with NODE_ENV=production',
    );
    const prodName = new URL(url);
    prodName.pathname = '/hasael_production';
    expect(
      (await run({ ...credentials, DATABASE_URL: prodName.href })).text,
    ).toContain('looks like a production database');
    const remote = new URL(url);
    remote.hostname = 'db.example.com';
    expect(
      (await run({ ...credentials, DATABASE_URL: remote.href })).text,
    ).toContain('Refusing remote database host');

    expect(await account(email)).toBeUndefined();
  });
});
