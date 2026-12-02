import { errors, ref, response, security } from './doc-helpers.js';
const cursor = {
  type: 'string',
  pattern: '^(0|[1-9][0-9]{0,18})$',
  default: '0',
  description: 'Event ID as a string; maximum 9223372036854775807.',
};
export const realtimeTags = [
  { name: 'Events', description: 'Organization-scoped event history and live updates' },
];
export const realtimeSchemas = {
  EventRecord: {
    type: 'object',
    required: ['id', 'orgId', 'type', 'payload', 'createdAt'],
    properties: {
      id: { type: 'string' },
      orgId: { type: 'string', format: 'uuid' },
      type: {
        type: 'string',
        enum: [
          'ticket.created',
          'ticket.updated',
          'ticket.access_changed',
          'ticket.overdue',
          'comment.created',
          'members.changed',
        ],
      },
      payload: {
        type: 'object',
        additionalProperties: true,
        description:
          'ticket.access_changed contains an empty object and no ticket title/ID. It tells a former assignee to discard cached detail and refresh.',
      },
      createdAt: { type: 'string', format: 'date-time' },
    },
  },
};
export const realtimePaths = {
  '/events/recent': {
    get: {
      tags: ['Events'],
      security,
      operationId: 'getRecentActivity',
      summary: 'Get recent activity, SLA alerts and a live cursor',
      responses: {
        '200': response(
          'Latest 50 permitted events and 20 permitted SLA alerts. Agents receive currently assigned ticket data only. Admins and Viewers receive company ticket data; membership events are Admin/self only.',
          {
            type: 'object',
            required: ['events', 'notifications', 'cursor'],
            properties: {
              events: {
                type: 'array',
                items: {
                  allOf: [
                    ref('EventRecord'),
                    {
                      type: 'object',
                      properties: { ticketTitle: { type: 'string', nullable: true } },
                    },
                  ],
                },
              },
              cursor: { type: 'string' },
              notifications: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['id', 'ticketId', 'title', 'priority', 'createdAt'],
                  properties: {
                    id: { type: 'string' },
                    ticketId: { type: 'string', format: 'uuid' },
                    title: { type: 'string' },
                    priority: { type: 'string' },
                    createdAt: { type: 'string', format: 'date-time' },
                  },
                },
              },
            },
          },
        ),
        '401': errors['401'],
        '500': errors['500'],
      },
    },
  },
  '/events': {
    get: {
      tags: ['Events'],
      security,
      operationId: 'listEvents',
      summary: 'Read your organization’s event history',
      description:
        'Filtered by current role and assignment. A sparse result may advance nextCursor over hidden events; pass that cursor when resuming.',
      parameters: [
        { name: 'after', in: 'query', schema: cursor },
        {
          name: 'limit',
          in: 'query',
          schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
        },
      ],
      responses: {
        '200': response('Events ordered by ID.', {
          type: 'object',
          required: ['events', 'nextCursor'],
          properties: {
            events: { type: 'array', items: ref('EventRecord') },
            nextCursor: { type: 'string' },
          },
        }),
        '400': errors['400'],
        '401': errors['401'],
        '500': errors['500'],
      },
    },
  },
  '/events/stream': {
    get: {
      tags: ['Events'],
      security,
      operationId: 'streamEvents',
      summary: 'Receive live updates using Server-Sent Events',
      description:
        'Long-lived response. Test with EventSource or curl --no-buffer. Last-Event-ID takes precedence over after. Removed or expired sessions are disconnected. Current role and assignment are checked on every poll. A former assignee receives ticket.access_changed with an empty payload and no title, rather than reassigned ticket data.',
      parameters: [
        { name: 'after', in: 'query', schema: cursor },
        {
          name: 'Last-Event-ID',
          in: 'header',
          required: false,
          schema: { type: 'string', description: 'Last successfully received event ID.' },
        },
      ],
      responses: {
        '200': {
          description: 'Named SSE events with IDs and JSON data.',
          content: { 'text/event-stream': { schema: { type: 'string' } } },
        },
        '400': errors['400'],
        '401': errors['401'],
        '500': errors['500'],
      },
    },
  },
};
