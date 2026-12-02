import { writeFile } from 'node:fs/promises';
import { apiDocument as openApiDocument } from './api-document.js';

await writeFile('openapi.json', `${JSON.stringify(openApiDocument, null, 2)}\n`, 'utf8');
console.log('Exported openapi.json with authentication, members, tickets and events.');
