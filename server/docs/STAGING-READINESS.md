# Staging backend readiness

Run one backend replica with `NODE_ENV=production`. Node.js 24 on a Debian Bookworm-based image and PostgreSQL 16 are the initial runtime targets. Generate Prisma before compiling (`npm run prisma:generate`, `npm run build`). Run `npm run migrate:deploy` from a separate migration runtime with the migration files and Prisma CLI available. Include the migration files for the compiled provisioning CLI, generated Prisma client, existing auth and payment assets copied by Nest, and matching Playwright Chromium (1.66.0) with its system dependencies. Verify the receipt fonts and Arabic rendering in the Linux container.

## Network and process

Publish the API port on host loopback only, for example 127.0.0.1, with isolated Docker networking for the database. Only host Nginx should reach the published API. Nginx must overwrite forwarded client IP headers from the actual peer and set forwarded protocol/host itself. Trust exactly one proxy hop in staging. Preserve the existing application rate limits. Nginx should allow a 60 MB request body on the farm-photo upload route specifically. Configure Nginx security headers, HSTS and CSP in the deployment phase.

Use Docker init and a 30-second stop grace period. SIGTERM drains background work and receipt rendering, then closes HTTP and PostgreSQL connections. The default shutdown watchdog is 25 seconds. Set Docker log rotation to 20 MB per file, up to five files. Nest emits JSON in production; keep Observe disabled.

## Configuration and operations

Use `.env.example` as the variable reference. Populate unique JWT secrets, HTTPS public origins and URLs, PostgreSQL, Google OAuth, Cloudinary, Paymob test credentials and SMTP before public staging. Provider credentials are checked locally at startup; actual connectivity and domain-specific testing follow deployment. MapTiler is a frontend requirement. `ISOLATED_LOCAL_TEST` is reserved for explicitly local tests. Never configure live payments.

Probe `/health/live` for process liveness and `/health/ready` for PostgreSQL readiness. Readiness returns HTTP 503 on failure or during shutdown. Default database pool is 10 connections, 5-second connect timeout, 30-second idle and statement timeouts, and 60-second idle transaction timeout. Reservation expiry retains its 60-second default sweep. Receipt generation permits two concurrent Chromium instances and ten queued requests with 30-second waiting and rendering limits.

Provision administrators manually after migrations using an interactive terminal:

```sh
npm run provision:staging-admin -- --email admin@example.com --expect-host db --expect-database hasael_staging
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

These examples assume a preconfigured private network named `hasael-private` and a separate PostgreSQL 16 container named `db` with a persistent volume and no published database port. Store environment files outside the repository. Supply only `DATABASE_URL` in the database file and the full production configuration, including `PORT=3000` and Paymob test credentials, in the backend file.

Establish database backup protection before staging deployment or migration execution. Run the one-time migration service explicitly and check its exit status before starting the API. The `migration` target uses the locked Prisma 7.10.1 CLI with `prisma7.config.ts`, contains no Chromium and defaults to CLI help.

```sh
docker run --rm --init --network hasael-private --env-file /etc/hasael/database.env hasael-migration:phase-9.5 npm run migrate:deploy
```

Start a single API replica behind host Nginx. Reserve `127.0.0.1:8100` for the frontend.

```sh
docker run -d --name hasael-backend --init --stop-timeout 30 --network hasael-private \
  --env-file /etc/hasael/backend.env -p 127.0.0.1:8101:3000 \
  --log-opt max-size=20m --log-opt max-file=5 hasael-backend:phase-9.5
curl -fsS http://127.0.0.1:8101/health/ready
```

Docker probes `/health/ready` on container port 3000 every 30 seconds. Provision each administrator manually after migrations, using the expected database identity described above.

```sh
docker run --rm -it --init --network hasael-private --env-file /etc/hasael/database.env \
  hasael-backend:phase-9.5 node dist/cli/provision-staging-admin.js --email admin@example.com --expect-host db --expect-database hasael_staging
```

Phase 9.9 covers startup, migrations, database integration, health responses and graceful shutdown. Nginx configuration, domain configuration, provider E2E verification and deployment follow in later phases.
