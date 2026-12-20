import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import type { Readable, Writable } from 'node:stream';
import { PrismaPg } from '@prisma/adapter-pg';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { parse as parseEnv } from 'dotenv';
import { Pool } from 'pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { Role, UserStatus } from '../generated/prisma/enums.js';
import { RegisterDto } from '../modules/auth/dto/register.dto.js';
import { PasswordService } from '../modules/auth/services/password.service.js';
import { ensureRoleProfile } from '../modules/users/profiles/profile-provisioning.js';

/**
 * Provisions the initial platform administrator from ADMIN_EMAIL and
 * ADMIN_PASSWORD in the backend `.env`.
 *
 * Safety contract:
 * - Settings come only from the env file. The shell environment can never
 *   redirect the target database or supply credentials, except NODE_ENV,
 *   which can only add a refusal.
 * - Only local (loopback) databases are accepted. NODE_ENV=production,
 *   production-looking database names, connection failures, identity
 *   mismatches and unapplied migrations are all refused before any write.
 * - Nothing is written until the operator confirms by typing the database
 *   name, or passes `--confirm <database>`.
 * - The account change runs in one transaction. An existing account keeps
 *   its password, profile and roles; only the ADMIN role is added.
 * - ADMIN_PASSWORD is never printed.
 */

export const ADMIN_FULL_NAME = 'Platform Administrator';
const EXAMPLE_EMAIL = 'your-admin@email.com';
const EXAMPLE_PASSWORD = 'YourStrongPassword';
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const PRODUCTION_NAME = /prod|live/i;

export class ProvisioningError extends Error {
  override name = 'ProvisioningError';
}

export interface AdminCredentials {
  email: string;
  password: string;
}

export interface ProvisioningTarget {
  url: string;
  host: string;
  port: string;
  database: string;
}

/** Validates ADMIN_EMAIL / ADMIN_PASSWORD with the registration rules. */
export function readAdminCredentials(
  env: Record<string, string | undefined>,
): AdminCredentials {
  const email = env.ADMIN_EMAIL;
  const password = env.ADMIN_PASSWORD;
  const missing = [
    !email?.trim() && 'ADMIN_EMAIL',
    !password && 'ADMIN_PASSWORD',
  ].filter(Boolean);
  if (missing.length)
    throw new ProvisioningError(
      `${missing.join(' and ')} must be set in the backend .env file.`,
    );
  if (email!.trim().toLowerCase() === EXAMPLE_EMAIL)
    throw new ProvisioningError(
      'ADMIN_EMAIL still holds the example value; set a real address.',
    );
  if (password === EXAMPLE_PASSWORD)
    throw new ProvisioningError(
      'ADMIN_PASSWORD still holds the example value; set a strong password.',
    );
  if (!password!.trim())
    throw new ProvisioningError('ADMIN_PASSWORD must not be blank.');

  // The same DTO rules the public registration endpoint applies, including
  // email normalization (trim + lowercase).
  const dto = plainToInstance(RegisterDto, {
    fullName: ADMIN_FULL_NAME,
    email,
    password,
    confirmPassword: password,
  });
  const errors = validateSync(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const invalid = errors.map((error) => error.property);
  if (invalid.includes('email'))
    throw new ProvisioningError('ADMIN_EMAIL is not a valid email address.');
  if (invalid.includes('password'))
    throw new ProvisioningError(
      'ADMIN_PASSWORD does not meet the password rules (at least 8 characters).',
    );
  if (invalid.length)
    throw new ProvisioningError('ADMIN_EMAIL / ADMIN_PASSWORD are invalid.');
  return { email: dto.email, password: dto.password };
}

/** Refuses anything but a local PostgreSQL database outside production. */
export function checkProvisioningTarget(
  raw: string | undefined,
  nodeEnv: (string | undefined)[],
): ProvisioningTarget {
  if (nodeEnv.some((value) => value?.trim().toLowerCase() === 'production'))
    throw new ProvisioningError(
      'Refusing to run with NODE_ENV=production. Production administrators are not provisioned by this command.',
    );
  if (!raw?.trim())
    throw new ProvisioningError(
      'DATABASE_URL must be set in the backend .env file.',
    );
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new ProvisioningError('DATABASE_URL is not a valid URL.');
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:')
    throw new ProvisioningError('DATABASE_URL must be a PostgreSQL URL.');
  const host = url.hostname.toLowerCase();
  if (!LOOPBACK.has(host) && !/^127\.\d+\.\d+\.\d+$/.test(host))
    throw new ProvisioningError(
      `Refusing remote database host "${host}". Only local development databases can be provisioned with this command.`,
    );
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!database)
    throw new ProvisioningError('DATABASE_URL does not name a database.');
  if (PRODUCTION_NAME.test(database))
    throw new ProvisioningError(
      `Refusing database "${database}": the name looks like a production database.`,
    );
  return { url: url.href, host, port: url.port || '5432', database };
}

export interface DatabaseIdentity {
  name: string;
  applied: string[];
  hasTables: boolean;
}

export type IdentityQuery = () => Promise<DatabaseIdentity>;

/** Verifies the connected database is the named, fully migrated Hasael DB. */
export function verifyDatabaseIdentity(
  target: ProvisioningTarget,
  identity: DatabaseIdentity,
  expectedMigrations: string[],
): { applied: number; extra: string[] } {
  if (identity.name !== target.database)
    throw new ProvisioningError(
      `Connected to database "${identity.name}", expected "${target.database}". Nothing was changed.`,
    );
  if (!identity.hasTables)
    throw new ProvisioningError(
      `Database "${target.database}" has no Hasael schema. Run the migrations first; nothing was changed.`,
    );
  const applied = new Set(identity.applied);
  const missing = expectedMigrations.filter((name) => !applied.has(name));
  if (missing.length)
    throw new ProvisioningError(
      `Database "${target.database}" is missing ${missing.length} migration(s) (first: ${missing[0]}). Run "npx prisma migrate deploy" first; nothing was changed.`,
    );
  const expected = new Set(expectedMigrations);
  return {
    applied: identity.applied.length,
    extra: identity.applied.filter((name) => !expected.has(name)),
  };
}

export function findServerRoot(start = import.meta.dirname): string {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, 'prisma', 'migrations'))) return dir;
    const parent = dirname(dir);
    if (parent === dir)
      throw new ProvisioningError('Could not locate the backend project root.');
    dir = parent;
  }
}

export function migrationNames(migrationsDir: string): string[] {
  return readdirSync(migrationsDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        existsSync(join(migrationsDir, entry.name, 'migration.sql')),
    )
    .map((entry) => entry.name)
    .sort();
}

type Plan =
  | { action: 'create' }
  | {
      action: 'promote' | 'none';
      userId: string;
      roles: Role[];
      status: UserStatus;
      passwordHash: string | null;
    };

async function planFor(prisma: PrismaClient, email: string): Promise<Plan> {
  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      status: true,
      passwordHash: true,
      roles: { select: { role: true }, orderBy: { assignedAt: 'asc' } },
    },
  });
  if (!user) return { action: 'create' };
  const roles = user.roles.map((entry) => entry.role);
  return {
    action: roles.includes(Role.ADMIN) ? 'none' : 'promote',
    userId: user.id,
    roles,
    status: user.status,
    passwordHash: user.passwordHash,
  };
}

export interface ProvisionOptions {
  argv?: string[];
  /** Defaults to `<server>/.env`. */
  envFile?: string;
  /** Defaults to `<server>/prisma/migrations`. */
  migrationsDir?: string;
  /** NODE_ENV from the shell; refusal only. */
  shellNodeEnv?: string;
  input?: Readable & { isTTY?: boolean };
  output?: Writable;
  passwords?: PasswordService;
}

function parseArgs(argv: string[]) {
  const options: { envFile?: string; confirm?: string } = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const [flag, inline] = arg.split(/=(.*)/s, 2);
    const value = () => {
      const next = inline ?? argv[++i];
      if (next === undefined || next === '')
        throw new ProvisioningError(`${flag} needs a value.`);
      return next;
    };
    if (flag === '--env-path') options.envFile = value();
    else if (flag === '--confirm') options.confirm = value();
    else
      throw new ProvisioningError(
        `Unknown argument "${flag}". Usage: npm run provision:admin [-- --confirm <database>] [--env-path <path>]`,
      );
  }
  return options;
}

/**
 * Runs the whole command. Returns the exit code; never throws for expected
 * refusals. Every message goes to `output` and never includes the password.
 */
export async function runProvisionAdmin(
  options: ProvisionOptions = {},
): Promise<number> {
  const output = options.output ?? process.stdout;
  const say = (line = '') => output.write(line + '\n');
  let pool: Pool | undefined;
  let prisma: PrismaClient | undefined;
  try {
    const args = parseArgs(options.argv ?? []);
    const root =
      options.envFile && options.migrationsDir ? '' : findServerRoot();
    const envFile = args.envFile ?? options.envFile ?? join(root, '.env');
    if (!existsSync(envFile))
      throw new ProvisioningError(`Backend env file not found: ${envFile}`);
    const env = parseEnv(readFileSync(envFile));

    // Everything is validated before the first connection.
    const credentials = readAdminCredentials(env);
    const target = checkProvisioningTarget(env.DATABASE_URL, [
      env.NODE_ENV,
      options.shellNodeEnv,
    ]);
    const expected = migrationNames(
      options.migrationsDir ?? join(root, 'prisma', 'migrations'),
    );

    say('Hasael ADMIN provisioning');
    say(`  Database: ${target.database} on ${target.host}:${target.port}`);

    pool = new Pool({ connectionString: target.url, max: 2 });
    let identity: DatabaseIdentity;
    try {
      identity = await readIdentity(pool);
    } catch (error) {
      throw new ProvisioningError(
        `Could not read database "${target.database}" (${(error as { code?: string }).code ?? 'connection failed'}). Nothing was changed.`,
      );
    }
    const verified = verifyDatabaseIdentity(target, identity, expected);
    say(
      `  Verified: current_database() = ${identity.name}; ${verified.applied} migrations applied` +
        (verified.extra.length
          ? `; ${verified.extra.length} not in this branch (${verified.extra.join(', ')})`
          : ''),
    );

    prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
    const plan = await planFor(prisma, credentials.email);
    say(`  Account: ${credentials.email}`);

    if (plan.action !== 'create' && plan.status !== UserStatus.ACTIVE)
      throw new ProvisioningError(
        `The account is ${plan.status}. Refusing to grant ADMIN to an inactive account; nothing was changed.`,
      );
    if (plan.action === 'none') {
      say(
        '  Result: the account already has the ADMIN role. Nothing was changed.',
      );
      return 0;
    }

    say(
      plan.action === 'create'
        ? '  Action: create a new account with only the ADMIN role, using ADMIN_PASSWORD.'
        : `  Action: add the ADMIN role to the existing account (current roles: ${plan.roles.join(', ') || 'none'}). Its password, profile and roles are kept.`,
    );

    if (!(await confirmed(target.database, args.confirm, options, say))) {
      say('Aborted: not confirmed. Nothing was changed.');
      return 1;
    }

    const passwords = options.passwords ?? new PasswordService();
    const passwordHash =
      plan.action === 'create'
        ? await passwords.hashPassword(credentials.password)
        : undefined;

    const result = await prisma.$transaction(async (tx) => {
      const current = await tx.user.findUnique({
        where: { email: credentials.email },
        select: { id: true, status: true },
      });
      if (plan.action === 'create') {
        if (current)
          throw new ProvisioningError(
            'The account was created by someone else after confirmation. Nothing was changed; run the command again.',
          );
        const user = await tx.user.create({
          data: {
            fullName: ADMIN_FULL_NAME,
            email: credentials.email,
            passwordHash,
            roles: { create: { role: Role.ADMIN } },
          },
          select: { id: true },
        });
        await ensureRoleProfile(tx, user.id, Role.ADMIN);
        return user.id;
      }
      if (current?.id !== plan.userId || current.status !== UserStatus.ACTIVE)
        throw new ProvisioningError(
          'The account changed after confirmation. Nothing was changed; run the command again.',
        );
      await tx.userRole.upsert({
        where: { userId_role: { userId: plan.userId, role: Role.ADMIN } },
        create: { userId: plan.userId, role: Role.ADMIN },
        update: {},
      });
      await ensureRoleProfile(tx, plan.userId, Role.ADMIN);
      return plan.userId;
    });

    if (plan.action === 'create') {
      say(`Created the ADMIN account ${credentials.email} (id ${result}).`);
      say(
        'Sign in with ADMIN_EMAIL and ADMIN_PASSWORD; the account opens on /admin/dashboard.',
      );
    } else {
      say(`Added the ADMIN role to ${credentials.email} (id ${result}).`);
      say(
        `Roles now: ${[...plan.roles, Role.ADMIN].join(', ')}. Password and profile were not changed.`,
      );
      const matches =
        plan.passwordHash !== null &&
        (await passwords.comparePassword(
          credentials.password,
          plan.passwordHash,
        ));
      say(
        plan.passwordHash === null
          ? 'Note: this account has no password (Google sign-in). ADMIN_PASSWORD was not applied.'
          : matches
            ? 'Note: ADMIN_PASSWORD matches the existing password.'
            : 'Note: ADMIN_PASSWORD does NOT match the existing password, which was kept. Sign in with the existing password.',
      );
      say(
        'After signing in, switch the active role to ADMIN to open /admin/dashboard.',
      );
    }
    return 0;
  } catch (error) {
    if (error instanceof ProvisioningError) {
      say(`Refused: ${error.message}`);
      return 1;
    }
    // Unexpected failures: report the kind only, never driver detail that
    // could echo connection strings or values.
    const code = (error as { code?: string }).code;
    say(
      `Failed: ${(error as Error).name ?? 'Error'}${code ? ' ' + code : ''}. The transaction was rolled back; nothing was changed.`,
    );
    return 1;
  } finally {
    await prisma?.$disconnect().catch(() => undefined);
    await pool?.end().catch(() => undefined);
  }
}

export async function readIdentity(pool: Pool): Promise<DatabaseIdentity> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const { rows } = await client.query<{
      name: string;
      users: boolean;
      roles: boolean;
      migrations: boolean;
    }>(
      `SELECT current_database() AS name,
              to_regclass('public.users') IS NOT NULL AS users,
              to_regclass('public.user_roles') IS NOT NULL AS roles,
              to_regclass('public._prisma_migrations') IS NOT NULL AS migrations`,
    );
    const [row] = rows;
    const applied = row.migrations
      ? (
          await client.query<{ migration_name: string }>(
            `SELECT migration_name FROM _prisma_migrations
              WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
              ORDER BY migration_name`,
          )
        ).rows.map((entry) => entry.migration_name)
      : [];
    return {
      name: row.name,
      applied,
      hasTables: row.users && row.roles && row.migrations,
    };
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    client.release();
  }
}

async function confirmed(
  database: string,
  flag: string | undefined,
  options: ProvisionOptions,
  say: (line?: string) => void,
): Promise<boolean> {
  if (flag !== undefined) return flag === database;
  const input = options.input ?? process.stdin;
  if (!input.isTTY) {
    say(
      `Confirmation required: re-run with "-- --confirm ${database}" or from an interactive terminal.`,
    );
    return false;
  }
  const rl = createInterface({
    input,
    output: options.output ?? process.stdout,
  });
  try {
    const answer = await rl.question(
      `Type the database name (${database}) to confirm: `,
    );
    return answer.trim() === database;
  } finally {
    rl.close();
  }
}
