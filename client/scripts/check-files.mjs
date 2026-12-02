import { readFileSync, statSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(resolve(root, 'client-files.json'), 'utf8'));
let missing = 0;

for (const relative of manifest.files) {
  const absolute = resolve(root, relative);
  let exists = false;
  if (absolute.startsWith(root + sep)) {
    try {
      const file = statSync(absolute);
      exists = file.isFile() && file.size > 0;
    } catch {
      exists = false;
    }
  }
  console.log(`${exists ? 'OK' : 'MISSING'} ${relative}`);
  if (!exists) missing++;
}

if (missing) {
  console.error(`Client installation is incomplete: ${missing} file(s) missing or empty.`);
  process.exitCode = 1;
} else {
  console.log(`All ${manifest.files.length} required client files are present.`);
}
