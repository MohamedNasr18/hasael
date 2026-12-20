# Staging backend readiness

Run one backend replica with `NODE_ENV=production`. Node.js 24 on a Debian Bookworm-based image and PostgreSQL 16 are the initial runtime targets. Generate Prisma before compiling (`npm run prisma:generate`, `npm run build`). Run `npm run migrate:deploy` from a separate migration runtime with the migration files and Prisma CLI available. Include the migration files for the compiled provisioning CLI, generated Prisma client, existing auth and payment assets copied by Nest, and matching Playwright Chromium (1.66.0) with its system dependencies. Verify the receipt fonts and Arabic rendering in the Linux container.

## Network and process

Publish the API port on host loopback only, for example 127.0.0.1, with isolated Docker networking for the database. Only host Nginx should reach the published API. Nginx must overwrite forwarded client IP headers from the actual peer and set forwarded protocol/host itself. Trust exactly one proxy hop in staging. Preserve the existing application rate limits. Nginx should allow a 60 MB request body on the farm-photo upload route specifically. Configure Nginx security headers, HSTS and CSP in the deployment phase.

Use Docker init and a 30-second stop grace period. SIGTERM drains background work and receipt rendering, then closes HTTP and PostgreSQL connections. The default shutdown watchdog is 25 seconds. Set Docker log rotation to 20 MB per file, up to five files. Nest emits JSON in production; keep Observe disabled.

## PostgreSQL 16 staging configuration

Run the official `postgres:16-bookworm` image as service `hasael-db` on the private Docker network `hasael-private`. Use Docker DNS at `hasael-db:5432`. Publish no database port on the host. Limit database network membership to the database, backend and authorized one-time jobs.

Mount the persistent named volume `hasael-pgdata` at `/var/lib/postgresql/data`. Initialize an empty staging volume with `POSTGRES_DB=hasael`, `POSTGRES_USER=postgres` and `POSTGRES_PASSWORD_FILE` pointing to a runtime-mounted secret. Never import development data. Reuse the volume across container replacements. Initialization settings apply only to an empty data directory.

The Prisma PostgreSQL schema and 17 migrations at backend revision `c47449a` use PostgreSQL 16 features, including native UUIDs, enums and partial indexes. The farm photo cleanup trigger uses the default PL/pgSQL language. No additional extensions are required. Phase 9.9 will verify execution on a fresh database.

### Roles and connection settings

Use the bootstrap superuser only for administration. Revoke public schema creation from `PUBLIC`. Create separate login roles without superuser, database creation or role creation privileges. Grant both `CONNECT` on `hasael` and `USAGE` on schema `public`.

- Give `hasael_migrate` schema `CREATE` and ownership of the objects it creates, including Prisma migration history. Use it only for the one-time migration job.
- Give `hasael_app` only required application table operations (`SELECT`, `INSERT`, `UPDATE`, `DELETE`) and sequence `USAGE` where needed. Include the trigger's insert into `photo_cleanup`. Keep DDL, object ownership and migration history writes out of the API role.
- Apply grants to existing and newly created application objects after each migration, before API startup. Grant read access to `_prisma_migrations` for the manual staging administrator CLI. Run that CLI with the application connection.

Inject a distinct `DATABASE_URL` into each process at runtime. Replace the placeholders with separately generated, URL-encoded passwords. Keep secret files outside the repository with owner-only access.

```text
# API and manual provisioning
DATABASE_URL=postgresql://hasael_app:<encoded-app-password>@hasael-db:5432/hasael
# One-time migration job
DATABASE_URL=postgresql://hasael_migrate:<encoded-migration-password>@hasael-db:5432/hasael
```

The API uses the Prisma PostgreSQL adapter with one `pg` pool per replica. Keep the existing defaults and allow separate connections for migrations, administration and backups.

| API setting | Default |
| --- | ---: |
| `DB_POOL_MAX` | 10 |
| `DB_CONNECTION_TIMEOUT_MS` | 5000 |
| `DB_IDLE_TIMEOUT_MS` | 30000 |
| `DB_STATEMENT_TIMEOUT_MS` | 30000 |
| `DB_IDLE_IN_TRANSACTION_TIMEOUT_MS` | 60000 |

### Startup order

1. Start PostgreSQL and configure roles. Probe inside the database container with `pg_isready -h 127.0.0.1 -p 5432 -U postgres -d hasael -t 3` every 10 seconds, with a 5-second timeout, 30-second start period and five retries. This checks server availability. Verify role access separately.
2. Require a healthy database and a successful protected backup before running the separate `migration` target with `npm run migrate:deploy`. It uses `prisma7.config.ts`, `prisma/schema.prisma` and `prisma/migrations`. Stop deployment on backup or migration failure.
3. After exit code zero, apply and verify application grants. Start one API replica and wait for `/health/ready` to succeed before routing traffic.

### Backup and recovery

- Establish backup protection before staging deployment. Run PostgreSQL 16 `pg_dump -Fc -Z 6` against `hasael` before every deployment-related migration, including the first, and nightly. Use a restricted backup identity with read access to all required tables, sequences and migration history.
- Encrypt the compressed archive before writing it to persistent storage. Keep decryption keys separately. Use `/opt/projects/hasael/backups/postgresql/` outside the database volume, owned by the backup account with directory mode `0700`, file mode `0600` and umask `077`. Check dump and encryption exit codes, verify archive integrity and alert on failure.
- Retain seven daily and four weekly recovery points. Preserve the pre-migration backup through deployment verification. Add an independent encrypted offsite destination in the backup phase.
- Verify recovery by decrypting and restoring with `pg_restore --exit-on-error` into an isolated PostgreSQL 16 database. Recreate roles first, verify ownership, grants, migration history and representative row counts, and record the restore result. Repeat periodically and after backup changes.

## Configuration and operations

Use `.env.example` as the variable reference. Populate unique JWT secrets, HTTPS public origins and URLs, PostgreSQL, Google OAuth, Cloudinary, Paymob test credentials and SMTP before public staging. Provider credentials are checked locally at startup; actual connectivity and domain-specific testing follow deployment. MapTiler is a frontend requirement. `ISOLATED_LOCAL_TEST` is reserved for explicitly local tests. Never configure live payments.

Probe `/health/live` for process liveness and `/health/ready` for PostgreSQL readiness. Readiness returns HTTP 503 on failure or during shutdown. Reservation expiry retains its 60-second default sweep. Receipt generation permits two concurrent Chromium instances and ten queued requests with 30-second waiting and rendering limits.

Provision administrators manually after migrations using an interactive terminal:

```sh
npm run provision:staging-admin -- --email admin@example.com --expect-host hasael-db --expect-database hasael
```

Supply the real expected database name and host and inject `DATABASE_URL` through the runtime environment. The command verifies database identity and migrations, prompts for a hidden password and confirmation, and requires typing the database identity before creating a new ADMIN-only account. Repeat for independent administrators. Existing accounts remain unchanged. The development provisioning command stays separate.

## Docker images

Build both targets from the backend root. Use the same release tag for both images. Replace the example tag with the published Git revision for deployment.

```sh
docker build --target runtime -t hasael-backend:phase-9.5 .
docker build --target migration -t hasael-migration:phase-9.5 .
```

The default `runtime` target runs `node dist/main` as the unprivileged Node user. It installs Chromium and its system libraries with the locked Playwright Core CLI. Receipts embed the bundled IBM Plex Sans Arabic and Latin fonts, with Noto and Liberation available as fallbacks. Keep the asset allowlist in `.dockerignore` current when adding templates, images or fonts.

### Staging runbook

These examples assume the PostgreSQL configuration above. Supply only the migration URL in `migration.env` and only the application URL in `provision.env`. Use the application URL in `backend.env` with the full production configuration, including `PORT=3000` and Paymob test credentials.

Establish database backup protection before staging deployment or migration execution. Run the one-time migration service explicitly and check its exit status before starting the API. The `migration` target uses the locked Prisma 7.10.1 CLI with `prisma7.config.ts`, contains no Chromium and defaults to CLI help.

```sh
docker run --rm --init --network hasael-private --env-file /etc/hasael/migration.env hasael-migration:phase-9.5 npm run migrate:deploy
```

After verifying the application grants, start a single API replica behind host Nginx. Reserve `127.0.0.1:8100` for the frontend.

```sh
docker run -d --name hasael-backend --init --stop-timeout 30 --network hasael-private \
  --env-file /etc/hasael/backend.env -p 127.0.0.1:8101:3000 \
  --log-opt max-size=20m --log-opt max-file=5 hasael-backend:phase-9.5
curl -fsS http://127.0.0.1:8101/health/ready
```

Docker probes `/health/ready` on container port 3000 every 30 seconds. Provision each administrator manually after migrations, using the expected database identity described above.

```sh
docker run --rm -it --init --network hasael-private --env-file /etc/hasael/provision.env \
  hasael-backend:phase-9.5 node dist/cli/provision-staging-admin.js --email admin@example.com --expect-host hasael-db --expect-database hasael
```

Phase 9.9 covers startup, migrations, database integration, health responses and graceful shutdown. Nginx configuration, domain configuration, provider E2E verification and deployment follow in later phases.
