// Loaded before every Vitest file (unit and e2e). Whatever DATABASE_URL the
// shell or .env provides, tests start with an address that cannot connect.
// dotenv and @nestjs/config never override an existing value, so only a suite
// that passes the guard and stubs DATABASE_URL itself can reach PostgreSQL.
import { UNCONFIGURED_DATABASE_URL } from './test-database-guard.mjs';

process.env.DATABASE_URL = UNCONFIGURED_DATABASE_URL;
