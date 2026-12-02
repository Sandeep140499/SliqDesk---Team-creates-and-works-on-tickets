import { openApiDocument } from './openapi.js';
import { memberPaths, memberTags } from './members-documentation.js';
import { ticketPaths, ticketSchemas, ticketTags } from './ticket-documentation.js';
import { realtimePaths, realtimeSchemas, realtimeTags } from './realtime-documentation.js';

export const apiDocument = {
  ...openApiDocument,
  info: {
    ...openApiDocument.info,
    version: '1.0.0',
    description:
      'SliqDesk PostgreSQL backend: authentication, member management, tickets, comments, and live events. Execute Login here before authenticated operations. This same-origin page reuses the HttpOnly session cookie. JSON writes require X-Sliq-Request: 1, added automatically by this UI. Signup does not log in automatically. Final requested permissions: Admins and Viewers create tickets; only Admins assign; Agents see only their assigned tickets; Viewers track all company tickets but cannot update or comment. Member usernames receive the company email suffix on the server.',
  },
  tags: [...openApiDocument.tags, ...memberTags, ...ticketTags, ...realtimeTags],
  paths: { ...openApiDocument.paths, ...memberPaths, ...ticketPaths, ...realtimePaths },
  components: {
    ...openApiDocument.components,
    schemas: { ...openApiDocument.components.schemas, ...ticketSchemas, ...realtimeSchemas },
  },
};
