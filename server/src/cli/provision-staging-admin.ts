import 'reflect-metadata';
import { runProvisionStagingAdmin } from './staging-admin-provisioning.js';

// node dist/cli/provision-staging-admin.js --email <email> \
//   --expect-host <host> --expect-database <database>
// Reads DATABASE_URL from the environment only (no .env file is loaded).
process.exitCode = await runProvisionStagingAdmin({
  argv: process.argv.slice(2),
});
