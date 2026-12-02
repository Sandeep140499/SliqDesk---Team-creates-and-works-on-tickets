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
          'ticket.overdue',
          'comment.created',
          'members.changed',
        ],
      },
      payload: { type: 'object', additionalProperties: true },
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
        '200': response('Latest 50 events and 20 SLA alerts for your organization.', {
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
        }),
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
        'Long-lived response. Test with EventSource or curl --no-buffer. Last-Event-ID takes precedence over after. Removed or expired sessions are disconnected.',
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
