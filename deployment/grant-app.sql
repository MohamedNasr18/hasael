\set ON_ERROR_STOP on
-- Apply only after a successful migration. Limit grants to Prisma-owned objects.
BEGIN;
SELECT format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO hasael_app', tablename)
FROM pg_tables
WHERE schemaname = 'public' AND tableowner = 'hasael_migrate'
  AND tablename <> '_prisma_migrations'
\gexec

GRANT SELECT ON TABLE public._prisma_migrations TO hasael_app;
SELECT format('GRANT USAGE ON SEQUENCE public.%I TO hasael_app', sequencename)
FROM pg_sequences
WHERE schemaname = 'public' AND sequenceowner = 'hasael_migrate'
\gexec
COMMIT;
