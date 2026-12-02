import { readFileSync, statSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(resolve(root, 'update-files.json'), 'utf8'));
const backend = [
  'Dockerfile',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'tsconfig.tests.json',
  'src/index.ts',
  'src/app.ts',
  'src/db.ts',
  'src/config.ts',
  'src/types.ts',
  'src/password.ts',
  'src/sessions.ts',
  'src/auth-routes.ts',
  'src/members-routes.ts',
  'src/ticket-routes.ts',
  'src/ticket-schema.ts',
  'src/ticket-types.ts',
  'src/event-routes.ts',
  'src/api-document.ts',
  'src/sla.ts',
  'src/worker.ts',
  'src/seed-data.ts',
  'src/setup.ts',
].map((path) => `backend/${path}`);
let missing = 0;
for (const relative of [
  ...manifest.files.map((file) => file.path),
  'update-files.json',
  ...backend,
]) {
  const absolute = resolve(root, relative);
  let valid = false;
  if (absolute.startsWith(root + sep)) {
    try {
      const file = statSync(absolute);
      valid = file.isFile() && file.size > 0;
    } catch {
      /* reported below */
    }
  }
  if (!valid) {
    console.error(`MISSING ${relative}`);
    missing++;
  }
}
if (missing) {
  console.error(
    `${missing} project file(s) are missing or empty. Keep the existing working backend in this project.`,
  );
  process.exitCode = 1;
} else {
  console.log('Full client, root configuration and required existing backend files are present.');
  console.log('Run npm run check for code checks, then the HTTP/browser checklist for behavior.');
}
