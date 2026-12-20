\set ON_ERROR_STOP on
\getenv app_password APP_DB_PASSWORD
\getenv migration_password MIGRATION_DB_PASSWORD

BEGIN;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE ROLE hasael_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'app_password';
CREATE ROLE hasael_migrate LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'migration_password';
GRANT CONNECT ON DATABASE hasael TO hasael_app, hasael_migrate;
GRANT USAGE ON SCHEMA public TO hasael_app, hasael_migrate;
GRANT CREATE ON SCHEMA public TO hasael_migrate;
COMMIT;
