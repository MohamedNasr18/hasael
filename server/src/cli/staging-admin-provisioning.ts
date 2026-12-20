import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { PrismaPg } from '@prisma/adapter-pg';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { Pool } from 'pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { Role, UserStatus } from '../generated/prisma/enums.js';
import { RegisterDto } from '../modules/auth/dto/register.dto.js';
import { PasswordService } from '../modules/auth/services/password.service.js';
import { ensureRoleProfile } from '../modules/users/profiles/profile-provisioning.js';
import {
  ADMIN_FULL_NAME,
  findServerRoot,
  migrationNames,
  ProvisioningError,
  readIdentity,
  verifyDatabaseIdentity,
  type ProvisioningTarget,
} from './admin-provisioning.js';

/**
 * Manual ADMIN provisioning for a deployed (staging) database, run by an
 * operator as a one-off container command:
 *
 *   node dist/cli/provision-staging-admin.js --email <email> \
 *     --expect-host <db host> --expect-database <db name>
 *
 * Safety contract:
 * - The target comes from DATABASE_URL in the process environment and must
 *   match --expect-host and --expect-database exactly.
 * - The database identity and every migration are verified before any write.
 * - Creates ADMIN-only accounts. An existing account is never modified: an
 *   active ADMIN-only account is reported unchanged, anything else is refused
 *   (suspended accounts, and public or mixed-role accounts).
 * - The password is read only from an interactive terminal, hidden and typed
 *   twice. It is never accepted as an argument and never printed.
 * - Nothing is written until the operator types `<database>@<host>`.
 */

export interface StagingProvisionOptions {
  argv?: string[];
  env?: Record<string, string | undefined>;
  migrationsDir?: string;
  input?: Readable & { isTTY?: boolean; setRawMode?: (raw: boolean) => unknown };
  output?: Writable;
  passwords?: PasswordService;
}

const USAGE =
  'Usage: provision-staging-admin --email <email> --expect-host <host> --expect-database <database>';

export function parseStagingArgs(argv: string[]) {
  const options: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const [flag, inline] = argv[i].split(/=(.*)/s, 2);
    if (/pass/i.test(flag))
      throw new ProvisioningError(
        'Passwords are never accepted as arguments; you will be asked for it.',
      );
    if (!['--email', '--expect-host', '--expect-database'].includes(flag))
      throw new ProvisioningError(`Unknown argument "${flag}". ${USAGE}`);
    const value = inline ?? argv[++i];
    if (!value?.trim()) throw new ProvisioningError(`${flag} needs a value.`);
    options[flag.slice(2)] = value.trim();
  }
  for (const key of ['email', 'expect-host', 'expect-database'])
    if (!options[key]) throw new ProvisioningError(`--${key} is required. ${USAGE}`);
  return {
    email: options.email,
    host: options['expect-host'].toLowerCase(),
    database: options['expect-database'],
  };
}

/** The DATABASE_URL target, which must be exactly the expected one. */
export function checkStagingTarget(
  raw: string | undefined,
  expected: { host: string; database: string },
): ProvisioningTarget {
  if (!raw?.trim())
    throw new ProvisioningError('DATABASE_URL is not set in the environment.');
  if (!URL.canParse(raw.trim()))
    throw new ProvisioningError('DATABASE_URL is not a valid URL.');
  const url = new URL(raw.trim());
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:')
    throw new ProvisioningError('DATABASE_URL must be a PostgreSQL URL.');
  const host = url.hostname.toLowerCase();
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (host !== expected.host || database !== expected.database)
    throw new ProvisioningError(
      `DATABASE_URL targets "${database}" on "${host}", not the expected "${expected.database}" on "${expected.host}". Nothing was changed.`,
    );
  return { url: url.href, host, port: url.port || '5432', database };
}

/** Registration rules (DTO) for the email and password. */
export function validateAdminInput(email: string, password?: string) {
  const dto = plainToInstance(RegisterDto, {
    fullName: ADMIN_FULL_NAME,
    email,
    password: password ?? 'placeholder-for-email-check',
    confirmPassword: password ?? 'placeholder-for-email-check',
  });
  const invalid = validateSync(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  }).map((error) => error.property);
  if (invalid.includes('email'))
    throw new ProvisioningError('The email address is not valid.');
  if (invalid.includes('password'))
    throw new ProvisioningError(
      'The password does not meet the password rules (at least 8 characters).',
    );
  if (invalid.length)
    throw new ProvisioningError('The account details are invalid.');
  return dto.email;
}

/** Reads terminal lines one at a time; hidden lines are not echoed. */
class TerminalLines {
  private buffer = '';
  private pending?: {
    hidden: boolean;
    resolve: (line: string) => void;
    reject: (error: Error) => void;
  };

  constructor(
    private readonly input: NonNullable<StagingProvisionOptions['input']>,
    private readonly output: Writable,
  ) {
    input.setRawMode?.(true);
    input.on('data', this.onData);
    input.resume();
  }

  next(question: string, hidden: boolean): Promise<string> {
    this.output.write(question);
    return new Promise((resolve, reject) => {
      this.pending = { hidden, resolve, reject };
      this.drain();
    });
  }

  close() {
    this.input.off('data', this.onData);
    this.input.setRawMode?.(false);
    this.input.pause();
  }

  private readonly onData = (chunk: Buffer | string) => {
    this.buffer += chunk.toString();
    this.drain();
  };

  private line = '';

  /** Consumes buffered input; visible lines are echoed, hidden ones are not. */
  private drain() {
    while (this.pending && this.buffer.length > 0) {
      const pending = this.pending;
      const char = this.buffer[0];
      this.buffer = this.buffer.slice(1);
      if (char === '\u0003') {
        this.buffer = '';
        this.line = '';
        this.pending = undefined;
        this.output.write('\n');
        pending.reject(new ProvisioningError('Cancelled. Nothing was changed.'));
      } else if (char === '\r' || char === '\n') {
        if (char === '\r' && this.buffer[0] === '\n')
          this.buffer = this.buffer.slice(1);
        const line = this.line;
        this.line = '';
        this.pending = undefined;
        this.output.write('\n');
        pending.resolve(line);
      } else if (char === '\u007f' || char === '\b') {
        if (this.line && !pending.hidden) this.output.write('\b \b');
        this.line = this.line.slice(0, -1);
      } else {
        this.line += char;
        if (!pending.hidden) this.output.write(char);
      }
    }
  }
}

export async function runProvisionStagingAdmin(
  options: StagingProvisionOptions = {},
): Promise<number> {
  const output = options.output ?? process.stdout;
  const say = (line = '') => output.write(line + '\n');
  const env = options.env ?? process.env;
  let pool: Pool | undefined;
  let prisma: PrismaClient | undefined;
  let terminal: TerminalLines | undefined;
  try {
    const args = parseStagingArgs(options.argv ?? []);
    const email = validateAdminInput(args.email);
    const target = checkStagingTarget(env.DATABASE_URL, args);
    const expected = migrationNames(
      options.migrationsDir ?? join(findServerRoot(), 'prisma', 'migrations'),
    );

    say('Hasael staging ADMIN provisioning');
    say(`  Database: ${target.database} on ${target.host}:${target.port}`);
    pool = new Pool({
      connectionString: target.url,
      max: 2,
      connectionTimeoutMillis: 10_000,
    });
    let identity;
    try {
      identity = await readIdentity(pool);
    } catch (error) {
      throw new ProvisioningError(
        `Could not read database "${target.database}" (${(error as { code?: string }).code ?? 'connection failed'}). Nothing was changed.`,
      );
    }
    const verified = verifyDatabaseIdentity(target, identity, expected);
    say(
      `  Verified: current_database() = ${identity.name}; ${verified.applied} migrations applied`,
    );

    prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
    const existing = await prisma.user.findUnique({
      where: { email },
      select: { id: true, status: true, roles: { select: { role: true } } },
    });
    say(`  Account: ${email}`);
    if (existing) {
      const roles = existing.roles.map((entry) => entry.role);
      if (existing.status !== UserStatus.ACTIVE)
        throw new ProvisioningError(
          `The account is ${existing.status}. Suspended accounts are never modified; nothing was changed.`,
        );
      if (roles.length === 1 && roles[0] === Role.ADMIN) {
        say('  Result: this is already an active ADMIN-only account. Nothing was changed.');
        return 0;
      }
      throw new ProvisioningError(
        `The account already exists with roles ${roles.join(', ') || 'none'}. Existing public or mixed-role accounts are never promoted; nothing was changed.`,
      );
    }

    const input = options.input ?? process.stdin;
    if (!input.isTTY)
      throw new ProvisioningError(
        'An interactive terminal is required to enter the password (for example `docker compose run --rm -it ...`). Nothing was changed.',
      );
    terminal = new TerminalLines(input, output);
    const password = await terminal.next('  New ADMIN password: ', true);
    const repeat = await terminal.next('  Repeat the password: ', true);
    if (password !== repeat)
      throw new ProvisioningError('The passwords do not match. Nothing was changed.');
    validateAdminInput(email, password);

    say('  Action: create a new account with only the ADMIN role.');
    const phrase = `${target.database}@${target.host}`;
    const answer = await terminal.next(`  Type ${phrase} to confirm: `, false);
    if (answer.trim() !== phrase) {
      say('Aborted: not confirmed. Nothing was changed.');
      return 1;
    }

    const passwordHash = await (
      options.passwords ?? new PasswordService()
    ).hashPassword(password);
    const userId = await prisma.$transaction(async (tx) => {
      if (await tx.user.findUnique({ where: { email }, select: { id: true } }))
        throw new ProvisioningError(
          'The account was created by someone else after confirmation. Nothing was changed.',
        );
      const user = await tx.user.create({
        data: {
          fullName: ADMIN_FULL_NAME,
          email,
          passwordHash,
          roles: { create: { role: Role.ADMIN } },
        },
        select: { id: true },
      });
      await ensureRoleProfile(tx, user.id, Role.ADMIN);
      return user.id;
    });
    say(`Created the ADMIN account ${email} (id ${userId}).`);
    say(
      `Audit: staging ADMIN created; database=${target.database}; host=${target.host}; user=${userId}; at=${new Date().toISOString()}`,
    );
    return 0;
  } catch (error) {
    if (error instanceof ProvisioningError) {
      say(`Refused: ${error.message}`);
      return 1;
    }
    const code = (error as { code?: string }).code;
    say(
      `Failed: ${(error as Error).name ?? 'Error'}${code ? ' ' + code : ''}. The transaction was rolled back; nothing was changed.`,
    );
    return 1;
  } finally {
    terminal?.close();
    await prisma?.$disconnect().catch(() => undefined);
    await pool?.end().catch(() => undefined);
  }
}
