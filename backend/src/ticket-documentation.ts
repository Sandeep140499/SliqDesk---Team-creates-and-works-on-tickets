import { TICKET_PRIORITIES, TICKET_STATUSES } from './ticket-types.js';
import {
  body,
  errors,
  idParameter,
  paging,
  ref,
  response,
  security,
  writeHeader,
} from './doc-helpers.js';
const uuid = { type: 'string', format: 'uuid' };
const date = { type: 'string', format: 'date-time' };
const editableProperties = {
  title: { type: 'string', minLength: 3, maxLength: 160, example: 'Unable to log in' },
  description: {
    type: 'string',
    minLength: 1,
    maxLength: 10_000,
    example: 'The customer receives an error after submitting credentials.',
  },
  priority: { type: 'string', enum: TICKET_PRIORITIES, example: 'high' },
  assigneeId: {
    ...uuid,
    nullable: true,
    description: 'Active Admin or Agent in your organization; null means unassigned.',
  },
};
const protectedOperation = { security, tags: ['Tickets'] };
export const ticketTags = [
  { name: 'Tickets', description: 'Organization-scoped support tickets' },
  { name: 'Comments', description: 'Ticket discussion' },
];
export const ticketSchemas = {
  Ticket: {
    type: 'object',
    required: [
      'id',
      'orgId',
      'title',
      'description',
      'status',
      'priority',
      'assigneeId',
      'createdById',
      'createdAt',
      'updatedAt',
      'firstResponseAt',
      'overdue',
      'overdueAt',
    ],
    properties: {
      id: uuid,
      orgId: uuid,
      title: { type: 'string' },
      description: { type: 'string' },
      status: { type: 'string', enum: TICKET_STATUSES },
      priority: { type: 'string', enum: TICKET_PRIORITIES },
      assigneeId: { ...uuid, nullable: true },
      createdById: uuid,
      createdAt: date,
      updatedAt: date,
      firstResponseAt: { ...date, nullable: true },
      overdue: { type: 'boolean' },
      overdueAt: { ...date, nullable: true },
      assigneeName: { type: 'string', nullable: true },
      creatorName: { type: 'string' },
      commentCount: { type: 'integer', minimum: 0 },
    },
  },
  TicketComment: {
    type: 'object',
    required: [
      'id',
      'orgId',
      'ticketId',
      'authorId',
      'authorName',
      'authorRole',
      'body',
      'createdAt',
    ],
    properties: {
      id: uuid,
      orgId: uuid,
      ticketId: uuid,
      authorId: uuid,
      authorName: { type: 'string' },
      authorRole: { type: 'string', enum: ['admin', 'agent'] },
      body: { type: 'string' },
      createdAt: date,
    },
  },
  Pagination: {
    type: 'object',
    required: ['page', 'limit', 'total', 'totalPages'],
    properties: {
      page: { type: 'integer' },
      limit: { type: 'integer' },
      total: { type: 'integer' },
      totalPages: { type: 'integer' },
    },
  },
  TicketResponse: { type: 'object', required: ['ticket'], properties: { ticket: ref('Ticket') } },
  TicketListResponse: {
    type: 'object',
    required: ['tickets', 'pagination'],
    properties: { tickets: { type: 'array', items: ref('Ticket') }, pagination: ref('Pagination') },
  },
  CommentResponse: {
    type: 'object',
    required: ['comment'],
    properties: { comment: ref('TicketComment') },
  },
  CommentListResponse: {
    type: 'object',
    required: ['comments', 'pagination'],
    properties: {
      comments: { type: 'array', items: ref('TicketComment') },
      pagination: ref('Pagination'),
    },
  },
};
export const ticketPaths = {
  '/tickets': {
    get: {
      ...protectedOperation,
      operationId: 'listTickets',
      summary: 'List and filter your organization’s tickets',
      description:
        'Overdue tickets are ordered first before pagination; newest creation time and ID break ties. Organization and all supplied filters still apply. Agents see only currently assigned tickets; Admins and Viewers see all company tickets.',
      parameters: [
        ...paging,
        { name: 'search', in: 'query', schema: { type: 'string', maxLength: 200 } },
        { name: 'overdue', in: 'query', schema: { type: 'string', enum: ['true', 'false'] } },
        { name: 'status', in: 'query', schema: { type: 'string', enum: TICKET_STATUSES } },
        { name: 'priority', in: 'query', schema: { type: 'string', enum: TICKET_PRIORITIES } },
        {
          name: 'assignee',
          in: 'query',
          description: 'Member UUID or unassigned.',
          schema: { oneOf: [uuid, { type: 'string', enum: ['unassigned'] }] },
        },
      ],
      responses: {
        '200': response('Newest tickets first.', ref('TicketListResponse')),
        '400': errors['400'],
        '401': errors['401'],
        '500': errors['500'],
      },
    },
    post: {
      ...protectedOperation,
      operationId: 'createTicket',
      summary: 'Create an open ticket',
      description:
        'Only Admins and Viewers can create tickets. Viewer requests start unassigned; supplying an assignee as Viewer returns 403. Only Admins assign work. Organization and creator come from the session.',
      parameters: [writeHeader],
      requestBody: body({
        type: 'object',
        additionalProperties: false,
        required: ['title', 'description'],
        properties: {
          ...editableProperties,
          priority: { ...editableProperties.priority, default: 'medium' },
        },
      }),
      responses: { '201': response('Ticket created.', ref('TicketResponse')), ...errors },
    },
  },
  '/tickets/stats': {
    get: {
      ...protectedOperation,
      operationId: 'getTicketStats',
      summary: 'Get workspace ticket counts and response target',
      responses: {
        '200': response('Counts include only your organization.', {
          type: 'object',
          required: [
            'total',
            'open',
            'in_progress',
            'resolved',
            'closed',
            'overdue',
            'mine',
            'responseTargetSeconds',
          ],
          properties: {
            total: { type: 'integer' },
            open: { type: 'integer' },
            in_progress: { type: 'integer' },
            resolved: { type: 'integer' },
            closed: { type: 'integer' },
            overdue: { type: 'integer' },
            mine: { type: 'integer' },
            responseTargetSeconds: { type: 'integer' },
          },
        }),
        '401': errors['401'],
        '500': errors['500'],
      },
    },
  },
  '/tickets/assignees': {
    get: {
      ...protectedOperation,
      operationId: 'listTicketAssignees',
      summary: 'List available Admins and Agents',
      responses: {
        '200': response('Active assignees in your organization.', {
          type: 'object',
          required: ['assignees'],
          properties: {
            assignees: {
              type: 'array',
              items: {
                type: 'object',
                required: ['id', 'name', 'role'],
                properties: {
                  id: uuid,
                  name: { type: 'string' },
                  role: { type: 'string', enum: ['admin', 'agent'] },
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
  '/tickets/{id}': {
    get: {
      ...protectedOperation,
      operationId: 'getTicket',
      summary: 'View a ticket',
      description:
        'Admins and Viewers read all company tickets. Agents read only currently assigned tickets; inaccessible IDs return 404.',
      parameters: [idParameter],
      responses: {
        '200': response('Ticket details.', ref('TicketResponse')),
        '400': errors['400'],
        '401': errors['401'],
        '404': errors['404'],
        '500': errors['500'],
      },
    },
    patch: {
      ...protectedOperation,
      operationId: 'updateTicket',
      summary: 'Update a ticket',
      description:
        'Admins can update any nonclosed company ticket and manage assignments. Agents can update only tickets currently assigned to them and cannot reassign; other ticket IDs return 404. Viewers cannot update existing tickets. Once resolved, only an Admin can reopen or close. Transitions: open → in_progress/resolved; in_progress → open/resolved; resolved → open/closed. Closed tickets are immutable.',
      parameters: [idParameter, writeHeader],
      requestBody: body({
        type: 'object',
        additionalProperties: false,
        minProperties: 1,
        properties: {
          ...editableProperties,
          status: { type: 'string', enum: TICKET_STATUSES },
          expectedUpdatedAt: {
            type: 'string',
            format: 'date-time',
            description: 'Timestamp from the last GET; stale updates return 409.',
          },
        },
      }),
      responses: { '200': response('Updated ticket.', ref('TicketResponse')), ...errors },
    },
  },
  '/tickets/{id}/comments': {
    get: {
      ...protectedOperation,
      tags: ['Comments'],
      operationId: 'listComments',
      summary: 'List ticket comments',
      description:
        'Uses ticket visibility rules. Agents cannot access comments on other or unassigned tickets.',
      parameters: [idParameter, ...paging],
      responses: {
        '200': response('Oldest comments first.', ref('CommentListResponse')),
        '400': errors['400'],
        '401': errors['401'],
        '404': errors['404'],
        '500': errors['500'],
      },
    },
    post: {
      ...protectedOperation,
      tags: ['Comments'],
      operationId: 'addComment',
      summary: 'Add a comment',
      description:
        'Admins can reply on nonclosed company tickets. Agents can reply only on their assigned nonclosed tickets. Viewers cannot comment.',
      parameters: [idParameter, writeHeader],
      requestBody: body({
        type: 'object',
        additionalProperties: false,
        required: ['body'],
        properties: {
          body: {
            type: 'string',
            minLength: 1,
            maxLength: 5_000,
            example: 'I am investigating this issue.',
          },
        },
      }),
      responses: { '201': response('Comment created.', ref('CommentResponse')), ...errors },
    },
  },
};
