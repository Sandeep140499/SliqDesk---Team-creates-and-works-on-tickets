import {
  body,
  errors,
  failure,
  idParameter,
  ref,
  response,
  security,
  writeHeader,
} from './doc-helpers.js';
const memberResponse = response('Public member details.', {
  type: 'object',
  required: ['member'],
  properties: { member: ref('User') },
});
const protectedOperation = { tags: ['Members'], security };
const role = { type: 'string', enum: ['admin', 'agent', 'viewer'], example: 'agent' };
export const memberTags = [
  { name: 'Members', description: 'Admin-only organization membership management' },
];
export const memberPaths = {
  '/members': {
    get: {
      ...protectedOperation,
      operationId: 'listMembers',
      summary: 'List your organization’s active members',
      responses: {
        '200': response('Active members.', {
          type: 'object',
          required: ['members'],
          properties: { members: { type: 'array', items: ref('User') } },
        }),
        '401': errors['401'],
        '403': errors['403'],
        '500': errors['500'],
      },
    },
    post: {
      ...protectedOperation,
      operationId: 'addMember',
      summary: 'Add a member',
      description:
        'An Admin sets one initial password; the member can log in immediately. Send a local username without @. The server appends the pinned company email domain; organization identity comes from the session. For compatibility a full email is accepted only within that domain. Send exactly one of username or email.',
      parameters: [writeHeader],
      requestBody: body({
        type: 'object',
        additionalProperties: false,
        required: ['name', 'password', 'role'],
        oneOf: [{ required: ['username'] }, { required: ['email'] }],
        example: {
          name: 'Rahul Sharma',
          username: 'rahul',
          role: 'agent',
          password: 'ChooseAUnique123!',
        },
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 80, example: 'Support Agent' },
          username: {
            type: 'string',
            minLength: 1,
            maxLength: 64,
            pattern: '^[a-z0-9](?:[a-z0-9._+-]*[a-z0-9])?$',
            example: 'rahul',
          },
          email: {
            type: 'string',
            format: 'email',
            maxLength: 254,
            description: 'Legacy alternative to username. Must use the company domain.',
          },
          password: {
            type: 'string',
            format: 'password',
            writeOnly: true,
            minLength: 10,
            maxLength: 128,
            example: 'SliqDesk123!',
          },
          role,
        },
      }),
      responses: {
        '201': memberResponse,
        ...errors,
        '409': failure('An active account already uses this email.'),
      },
    },
  },
  '/members/{id}/role': {
    patch: {
      ...protectedOperation,
      operationId: 'changeMemberRole',
      summary: 'Change a member’s role',
      description:
        'The organization must retain at least one Admin. Existing sessions read the updated role.',
      parameters: [idParameter, writeHeader],
      requestBody: body({
        type: 'object',
        additionalProperties: false,
        required: ['role'],
        properties: { role },
      }),
      responses: {
        '200': memberResponse,
        ...errors,
        '409': failure('The organization must retain at least one Admin.'),
      },
    },
  },
  '/members/{id}/password': {
    patch: {
      ...protectedOperation,
      operationId: 'resetMemberPassword',
      summary: 'Reset a member’s password and revoke their sessions',
      description:
        'Admin only, within the current organization. Existing sessions and streams lose access. The member can log in with the new password. Self-reset is rejected.',
      parameters: [idParameter, writeHeader],
      requestBody: body({
        type: 'object',
        additionalProperties: false,
        required: ['password'],
        properties: {
          password: {
            type: 'string',
            format: 'password',
            writeOnly: true,
            minLength: 10,
            maxLength: 128,
            example: 'SliqDesk123!',
          },
        },
      }),
      responses: {
        '204': { description: 'Password reset and existing sessions revoked. No response body.' },
        ...errors,
        '409': failure('Use another Admin to reset this account.'),
        '429': { description: 'Too many password reset attempts.' },
      },
    },
  },
  '/members/{id}': {
    delete: {
      ...protectedOperation,
      operationId: 'removeMember',
      summary: 'Remove a member and revoke their sessions',
      description:
        'Soft-deletes the member and deletes stored sessions. The last Admin cannot be removed.',
      parameters: [idParameter, writeHeader],
      responses: {
        '204': { description: 'Member removed. No response body.' },
        ...errors,
        '409': failure('The organization must retain at least one Admin.'),
      },
    },
  },
};
