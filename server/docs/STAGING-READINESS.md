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

Container build, Nginx configuration, domain configuration, provider E2E verification and deployment are follow-up phases.
