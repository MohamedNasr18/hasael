import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import {
  checkProvisioningTarget,
  ProvisioningError,
  readAdminCredentials,
  runProvisionAdmin,
  verifyDatabaseIdentity,
} from './admin-provisioning.js';

const PASSWORD = 'Unit-Secret-Pa55word';
const target = {
  url: 'postgresql://u@localhost:5432/hasael_dev',
  host: 'localhost',
  port: '5432',
  database: 'hasael_dev',
};

describe('readAdminCredentials', () => {
  it('normalizes the email like registration does', () => {
    expect(
      readAdminCredentials({
        ADMIN_EMAIL: '  Admin@Example.COM ',
        ADMIN_PASSWORD: PASSWORD,
      }),
    ).toEqual({ email: 'admin@example.com', password: PASSWORD });
  });

  it.each([
    [{}, 'ADMIN_EMAIL and ADMIN_PASSWORD must be set'],
    [{ ADMIN_EMAIL: 'a@b.co' }, 'ADMIN_PASSWORD must be set'],
    [
      { ADMIN_EMAIL: '  ', ADMIN_PASSWORD: PASSWORD },
      'ADMIN_EMAIL must be set',
    ],
    [
      { ADMIN_EMAIL: 'not-an-email', ADMIN_PASSWORD: PASSWORD },
      'not a valid email',
    ],
    [{ ADMIN_EMAIL: 'a@b.co', ADMIN_PASSWORD: 'short' }, 'password rules'],
    [
      { ADMIN_EMAIL: 'a@b.co', ADMIN_PASSWORD: '          ' },
      'must not be blank',
    ],
    [
      { ADMIN_EMAIL: 'your-admin@email.com', ADMIN_PASSWORD: PASSWORD },
      'example value',
    ],
    [
      { ADMIN_EMAIL: 'a@b.co', ADMIN_PASSWORD: 'YourStrongPassword' },
      'example value',
    ],
  ])('refuses %o', (env, message) => {
    expect(() => readAdminCredentials(env)).toThrow(ProvisioningError);
    expect(() => readAdminCredentials(env)).toThrow(message);
  });

  it('never echoes the password in an error', () => {
    try {
      readAdminCredentials({ ADMIN_EMAIL: 'bad', ADMIN_PASSWORD: PASSWORD });
    } catch (error) {
      expect((error as Error).message).not.toContain(PASSWORD);
    }
  });
});

describe('checkProvisioningTarget', () => {
  it('accepts local PostgreSQL databases', () => {
    for (const host of ['localhost', '127.0.0.1', '127.1.2.3', '[::1]'])
      expect(
        checkProvisioningTarget(`postgresql://u:p@${host}:5432/hasael_dev`, [
          'development',
        ]).database,
      ).toBe('hasael_dev');
  });

  it.each([
    [
      'postgresql://u:p@db.example.com:5432/hasael',
      ['development'],
      'remote database host',
    ],
    ['postgresql://u:p@10.0.0.5/hasael', [undefined], 'remote database host'],
    [
      'postgresql://u:p@localhost/hasael_prod',
      [undefined],
      'production database',
    ],
    [
      'postgresql://u:p@localhost/hasael_live',
      [undefined],
      'production database',
    ],
    [
      'postgresql://u:p@localhost/hasael',
      ['production'],
      'NODE_ENV=production',
    ],
    [
      'postgresql://u:p@localhost/hasael',
      [undefined, 'Production '],
      'NODE_ENV=production',
    ],
    ['mysql://u:p@localhost/hasael', [undefined], 'PostgreSQL URL'],
    ['postgresql://u:p@localhost/', [undefined], 'does not name a database'],
    ['not a url', [undefined], 'not a valid URL'],
    [undefined, [undefined], 'DATABASE_URL must be set'],
  ])('refuses %s (%o)', (url, nodeEnv, message) => {
    expect(() => checkProvisioningTarget(url, nodeEnv)).toThrow(message);
  });

  it('never echoes the database password', () => {
    try {
      checkProvisioningTarget('postgresql://u:TopSecret@db.example.com/x', [
        undefined,
      ]);
    } catch (error) {
      expect((error as Error).message).not.toContain('TopSecret');
    }
  });
});

describe('verifyDatabaseIdentity', () => {
  const expected = ['20260101_a', '20260102_b'];

  it('accepts the named, fully migrated database', () => {
    expect(
      verifyDatabaseIdentity(
        target,
        {
          name: 'hasael_dev',
          hasTables: true,
          applied: [...expected, '20260103_c'],
        },
        expected,
      ),
    ).toEqual({ applied: 3, extra: ['20260103_c'] });
  });

  it.each([
    [
      { name: 'other', hasTables: true, applied: expected },
      'expected "hasael_dev"',
    ],
    [{ name: 'hasael_dev', hasTables: false, applied: [] }, 'no Hasael schema'],
    [
      { name: 'hasael_dev', hasTables: true, applied: ['20260101_a'] },
      'missing 1 migration',
    ],
  ])('refuses %o', (identity, message) => {
    expect(() => verifyDatabaseIdentity(target, identity, expected)).toThrow(
      message,
    );
  });
});

describe('runProvisionAdmin (no database reached)', () => {
  const run = async (
    env: string,
    argv: string[] = [],
    shellNodeEnv?: string,
  ) => {
    const dir = mkdtempSync(join(tmpdir(), 'hasael-provision-'));
    const envFile = join(dir, '.env');
    writeFileSync(envFile, env);
    let text = '';
    const output = new Writable({
      write(chunk, _encoding, done) {
        text += String(chunk);
        done();
      },
    });
    const code = await runProvisionAdmin({
      argv,
      envFile,
      migrationsDir: dir,
      shellNodeEnv,
      output,
    });
    return { code, text };
  };

  it('stops before connecting when a variable is missing', async () => {
    const { code, text } = await run(
      'DATABASE_URL=postgresql://u@localhost/x\n',
    );
    expect(code).toBe(1);
    expect(text).toContain('ADMIN_EMAIL and ADMIN_PASSWORD must be set');
    expect(text).not.toContain('Database:');
  });

  it('refuses a remote target without connecting or echoing secrets', async () => {
    const { code, text } = await run(
      `ADMIN_EMAIL=a@b.co\nADMIN_PASSWORD=${PASSWORD}\nDATABASE_URL=postgresql://u:DbSecret@db.example.com/x\n`,
    );
    expect(code).toBe(1);
    expect(text).toContain('remote database host');
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain('DbSecret');
  });

  it('refuses when the shell says production even if the file does not', async () => {
    const { code, text } = await run(
      `ADMIN_EMAIL=a@b.co\nADMIN_PASSWORD=${PASSWORD}\nDATABASE_URL=postgresql://u@localhost/x\n`,
      [],
      'production',
    );
    expect(code).toBe(1);
    expect(text).toContain('NODE_ENV=production');
  });

  it('rejects unknown arguments', async () => {
    const { code, text } = await run('', ['--yes']);
    expect(code).toBe(1);
    expect(text).toContain('Unknown argument "--yes"');
  });
});
