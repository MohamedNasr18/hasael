# Hasael staging

Run the following steps from `hasael/deployment/` inside the backend checkout. The Compose project is `hasael`. Both backend targets build from `../server`. Keep the independent frontend checkout at `../../hasael-frontend` relative to this directory.

Example VPS layout under `/opt/projects/hasael/`:

```text
hasael/deployment/      Compose working directory
hasael/server/          Backend build context
hasael-frontend/        Frontend build context
backups/postgresql/     Protected backups outside both checkouts
```

## Prepare a release

1. Copy `.env.example` to `.env` locally and restrict it to the operator (mode 0600 on Linux). Create the bootstrap password file at `POSTGRES_PASSWORD_FILE` with a unique random password. Protect the secrets directory with mode 0700 and the file with 0600. Compose mounts it only in PostgreSQL.
2. Generate separate application and migration passwords as at least 32 random bytes each encoded in hex. Compose inserts these URL-safe values directly into the two `DATABASE_URL` values and passes the same raw passwords to the initialization SQL. Use distinct JWT secrets and fill in the production settings. Supply HTTPS origins and callbacks, matching Google client IDs, restricted MapTiler browser access and Paymob test credentials only. Set the SMTP password when using a mail user.
3. Replace the reserved API URL with the actual HTTPS API base URL. Only public Vite arguments enter the frontend build. The Dockerfile sets production mode and disables mocks. Rebuild and recreate the frontend whenever public values change. Tag the two backend images from the same revision. Validate quietly to avoid printing interpolated secrets.

```sh
docker compose --profile migration config --quiet
docker compose --profile migration build hasael-backend hasael-migrate hasael-frontend
```

## Initialize and migrate

Use explicit service names. Plain `up` excludes the migration job but can start the API before a fresh schema is ready. For upgrades, stop the API before taking the migration backup. Stop at any failed step.

```sh
docker compose up -d --wait hasael-db
```

The first boot initializes a fresh `hasael` database in `hasael-pgdata` and runs `init-roles.sql` once. Keep development data separate. The bootstrap administrator creates two non-superuser logins with database CONNECT and public schema USAGE. Only `hasael_migrate` receives schema CREATE and owns migrated objects. The API uses `hasael_app`. The TCP health probe checks availability only. Verify both logins exist before continuing.

```sh
docker compose exec -T hasael-db psql -X -U postgres -d hasael -c "SELECT rolname, rolsuper, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname IN ('hasael_app','hasael_migrate');"
```

Expect two rows with all three flags false. Initialization scripts do not replay on existing volumes. If initialization failed, stop and repair the roles as administrator. Coordinate password rotations in PostgreSQL and the deployment secrets.

**Backup gate:** Establish backup protection before staging deployment. Before every migration, including the first, require a successful PostgreSQL 16 `pg_dump -Fc -Z 6` of `hasael`, encrypted and integrity-checked under `/opt/projects/hasael/backups/postgresql/`. Follow the [backend recovery procedure](../server/docs/STAGING-READINESS.md#backup-and-recovery) for restricted access, nightly backups, retention and isolated restore verification. This is an operator prerequisite.

Run the one-time Prisma job after the backup succeeds. On exit code zero, apply the repeatable grants as administrator and check permissions before starting the API.

```sh
docker compose --profile migration run --rm hasael-migrate
docker compose exec -T hasael-db psql -X -U postgres -d hasael -f /opt/grant-app.sql
docker compose exec -T hasael-db psql -X -U postgres -d hasael -c "SELECT has_table_privilege('hasael_app','public.photo_cleanup','INSERT') AS cleanup_insert, has_table_privilege('hasael_app','public._prisma_migrations','SELECT') AS history_read, has_table_privilege('hasael_app','public._prisma_migrations','UPDATE') AS history_write, has_schema_privilege('hasael_app','public','CREATE') AS schema_create;"
```

Expect true, true, false, false. The grants cover application table CRUD and sequence usage on migration-owned objects, with read-only Prisma history for manual provisioning.

## Start and verify

```sh
docker compose up -d --wait hasael-backend
curl -fsS http://127.0.0.1:8101/health/ready
docker compose up -d --wait hasael-frontend
curl -fsS http://127.0.0.1:8100/health
docker compose ps
```

Host Nginx handles HTTPS and the two public subdomains. PostgreSQL is reachable only on the internal network at `hasael-db:5432`. The API also joins an outbound network for providers. The frontend uses its own network.

Provision an administrator manually in an interactive terminal after verifying the target database. Replace the example email and enter the password at the hidden prompt.

```sh
docker compose exec hasael-backend node dist/cli/provision-staging-admin.js --email admin@example.com --expect-host hasael-db --expect-database hasael
```

## Shutdown

```sh
docker compose stop hasael-frontend hasael-backend
docker compose stop hasael-db
```

Allow the API its 30-second shutdown grace period. Preserve the named volume mounted at `/var/lib/postgresql/data` across deployments and container replacements.
