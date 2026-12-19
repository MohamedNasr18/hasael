// `npm run provision:admin [-- --confirm <database>] [--env-path <path>]`
//
// Compiles the provisioning command (src/cli/provision-admin.ts) with the
// project's TypeScript settings into node_modules/.cache, then runs it, so it
// reuses the application's own PasswordService, DTO rules and Prisma client.
// A single node process keeps arguments intact on Windows.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
const build = spawnSync(
  process.execPath,
  [tsc, '-p', join(root, 'tsconfig.provision.json')],
  { stdio: 'inherit' },
);
if (build.status !== 0) {
  console.error('Refused: the provisioning command did not compile.');
  process.exitCode = 1;
} else {
  await import(
    pathToFileURL(
      join(root, 'node_modules/.cache/hasael-provision/cli/provision-admin.js'),
    ).href
  );
}
