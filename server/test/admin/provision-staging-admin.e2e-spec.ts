import { randomUUID } from 'node:crypto';
import { PassThrough, Writable } from 'node:stream';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runProvisionStagingAdmin } from '../../src/cli/staging-admin-provisioning.js';
import { requireTestDatabase } from '../support/test-database-guard.mjs';

const testDb = process.env.HASAEL_ADMIN_TEST_DATABASE_URL;

describe.skipIf(!testDb)('staging administrator provisioning', () => {
  let url: string;
  let pool: Pool;
  beforeAll(async () => {
    url = await requireTestDatabase('HASAEL_ADMIN_TEST_DATABASE_URL', {
      prefix: 'hasael_admin_test_',
    });
    pool = new Pool({ connectionString: url });
  });
  afterAll(async () => {
    await pool?.end();
  });

  it('creates an ADMIN-only account and keeps it unchanged on repeat', async () => {
    const target = new URL(url);
    const database = target.pathname.slice(1);
    const email = `${randomUUID()}@example.test`;
    const password = `Test-${randomUUID()}`;
    const input = Object.assign(new PassThrough(), { isTTY: true });
    input.write(`${password}\n${password}\n${database}@${target.hostname}\n`);
    let message = '';
    const output = new Writable({
      write(chunk, _encoding, done) {
        message += String(chunk);
        done();
      },
    });
    const options = {
      argv: [
        '--email',
        email,
        '--expect-host',
        target.hostname,
        '--expect-database',
        database,
      ],
      env: { DATABASE_URL: url },
      input,
      output,
    };
    expect(await runProvisionStagingAdmin(options)).toBe(0);
    const account = async () =>
      (
        await pool.query(
          'SELECT u.id, u.status, u."passwordHash", array_agg(r.role::text) AS roles FROM users u JOIN user_roles r ON r."userId"=u.id WHERE u.email=$1 GROUP BY u.id',
          [email],
        )
      ).rows[0];
    const created = await account();
    expect(created).toMatchObject({
      status: 'ACTIVE',
      roles: ['ADMIN'],
      passwordHash: expect.stringMatching(/^\$2[aby]\$12\$/),
    });
    expect(await runProvisionStagingAdmin(options)).toBe(0);
    expect(await account()).toEqual(created);
    expect(message).not.toContain(password);
    await pool.query('UPDATE users SET status=$1 WHERE id=$2', [
      'SUSPENDED',
      created.id,
    ]);
    expect(await runProvisionStagingAdmin(options)).toBe(1);
    expect(await account()).toMatchObject({
      status: 'SUSPENDED',
      roles: ['ADMIN'],
      passwordHash: created.passwordHash,
    });
  }, 30000);
});
