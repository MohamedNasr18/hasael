#!/usr/bin/env node
// Creates, marks and migrates a disposable PostgreSQL database for tests, or
// drops one that this script created.
//
//   node scripts/prepare-test-database.mjs create --server postgresql://user@127.0.0.1:5433 --prefix hasael_farm_test_
//   node scripts/prepare-test-database.mjs drop --url postgresql://user@127.0.0.1:5433/hasael_farm_test_<hex>
//
// `create` prints the new database URL on stdout. It never adopts an existing
// database: the marker is only ever written to a database created right here.
// `drop` refuses any database without the marker. Use a dedicated local
// cluster; the server must accept connections to its `postgres` database.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  TEST_DATABASE_MARKER,
  TestDatabaseGuardError,
  checkTestDatabaseUrl,
  verifyTestDatabase,
} from '../test/support/test-database-guard.mjs';

const serverRoot = fileURLToPath(new URL('..', import.meta.url));
const [command, ...rest] = process.argv.slice(2);
const args = Object.fromEntries(
  rest.flatMap((value, i) =>
    value.startsWith('--') ? [[value.slice(2), rest[i + 1]]] : [],
  ),
);
const quote = (name) => '"' + name.replaceAll('"', '""') + '"';

async function admin(url, run) {
  const maintenance = new URL(url);
  maintenance.pathname = '/postgres';
  const client = new pg.Client({ connectionString: maintenance.href });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

async function create() {
  if (!args.server || !args.prefix)
    throw new Error('create needs --server and --prefix');
  const url = new URL(args.server);
  url.pathname = '/' + args.prefix + randomBytes(16).toString('hex');
  const { database } = checkTestDatabaseUrl(url.href, { prefix: args.prefix });
  await admin(url.href, async (client) => {
    const exists = await client.query(
      'SELECT 1 FROM pg_database WHERE datname = $1',
      [database],
    );
    if (exists.rowCount)
      throw new TestDatabaseGuardError('the database already exists');
    await client.query('CREATE DATABASE ' + quote(database));
    await client.query(
      'COMMENT ON DATABASE ' +
        quote(database) +
        ' IS ' +
        pg.escapeLiteral(TEST_DATABASE_MARKER),
    );
  });
  await verifyTestDatabase(url.href, { prefix: args.prefix });
  const prisma = createRequire(import.meta.url).resolve(
    'prisma/build/index.js',
  );
  const migrate = spawnSync(
    process.execPath,
    [prisma, 'migrate', 'deploy', '--config', 'prisma7.config.ts'],
    {
      cwd: serverRoot,
      env: { ...process.env, DATABASE_URL: url.href },
      stdio: ['ignore', 'ignore', 'inherit'],
    },
  );
  if (migrate.status !== 0) throw new Error('prisma migrate deploy failed');
  process.stdout.write(url.href + '\n');
}

async function drop() {
  if (!args.url) throw new Error('drop needs --url');
  const database = decodeURIComponent(new URL(args.url).pathname.slice(1));
  const prefix = database.replace(/[a-f0-9]{16,64}$/, '');
  await verifyTestDatabase(args.url, { prefix });
  await admin(args.url, (client) =>
    client.query('DROP DATABASE ' + quote(database) + ' WITH (FORCE)'),
  );
  process.stdout.write('dropped ' + database + '\n');
}

try {
  if (command === 'create') await create();
  else if (command === 'drop') await drop();
  else throw new Error('usage: prepare-test-database.mjs create|drop ...');
} catch (error) {
  process.stderr.write(
    (error instanceof Error ? error.message : String(error)) + '\n',
  );
  process.exit(1);
}
