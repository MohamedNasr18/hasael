import 'reflect-metadata';
import { runProvisionAdmin } from './admin-provisioning.js';

// `npm run provision:admin [-- --confirm <database>] [--env-path <path>]`
process.exitCode = await runProvisionAdmin({
  argv: process.argv.slice(2),
  shellNodeEnv: process.env.NODE_ENV,
});
