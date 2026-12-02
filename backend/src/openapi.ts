const schemaRef = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const responseRef = (name: string) => ({ $ref: `#/components/responses/${name}` });

const identityExample = {
  organization: {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Sandeep Workspace',
  },
  user: {
    id: '22222222-2222-4222-8222-222222222222',
    orgId: '11111111-1111-4111-8111-111111111111',
    name: 'Sandeep Kumar Chaurasiya',
    email: 'sandeep@sliqdesk.test',
    role: 'admin',
  },
};

function errorResponse(description: string, code: string, message: string) {
  return {
    description,
    content: {
      'application/json': {
        schema: schemaRef('ErrorResponse'),
        example: { error: { code, message } },
      },
    },
  };
}

const writeResponses = {
  '400': responseRef('BadRequest'),
  '403': responseRef('InvalidRequest'),
  '413': responseRef('PayloadTooLarge'),
  '500': responseRef('InternalError'),
};
const writeHeader = { $ref: '#/components/parameters/SliqRequest' };

export const openApiDocument = {
  openapi: '3.0.3',
  info: {
    title: 'SliqDesk API',
    version: '1.1.0',
    description: [
      'PostgreSQL authentication stage of SliqDesk.',
      'For the demo: execute Login, then Current user, then Logout, then Current user again.',
      'Login sets an HttpOnly sliq_session cookie. This page and the API share an origin,',
      'so the browser stores and sends that cookie automatically. Do not paste a token into Authorize.',
      'A PowerShell or Postman login does not sign in this browser; log in here separately.',
      'Write requests require JSON and X-Sliq-Request: 1; this Swagger UI adds the header.',
      'Signup creates an organization and its Admin; login is a separate step.',
    ].join(' '),
  },
  servers: [{ url: '/api', description: 'API on the same server as this documentation' }],
  tags: [
    { name: 'Health', description: 'Database readiness' },
    { name: 'Authentication', description: 'Organization signup and cookie sessions' },
  ],
  paths: {
    '/health': {
      get: {
        tags: ['Health'],
        operationId: 'getHealth',
        summary: 'Check API and database readiness',
        security: [],
        responses: {
          '200': {
            description: 'PostgreSQL is reachable.',
            content: {
              'application/json': {
                schema: schemaRef('HealthResponse'),
                example: { status: 'ok', service: 'SliqDesk API', database: 'connected' },
              },
            },
          },
          '503': {
            description: 'PostgreSQL is unavailable.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['status', 'database'],
                  properties: {
                    status: { type: 'string', enum: ['error'] },
                    database: { type: 'string', enum: ['unavailable'] },
                  },
                },
                example: { status: 'error', database: 'unavailable' },
              },
            },
          },
        },
      },
    },
    '/auth/signup': {
      post: {
        tags: ['Authentication'],
        operationId: 'signup',
        summary: 'Create an organization and its Admin',
        description:
          'Creates both records in one transaction. Use a new email address; an existing active email returns 409. Does not log in automatically. Limited to 10 attempts per minute per IP.',
        security: [],
        parameters: [writeHeader],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: schemaRef('SignupRequest'),
              example: {
                name: 'Sandeep Kumar Chaurasiya',
                organizationName: 'Demo Workspace',
                email: 'new-admin@sliqdesk.test',
                password: 'SliqDesk123!',
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Organization and Admin created.',
            content: {
              'application/json': {
                schema: schemaRef('Identity'),
                example: {
                  ...identityExample,
                  organization: { ...identityExample.organization, name: 'Demo Workspace' },
                  user: { ...identityExample.user, email: 'new-admin@sliqdesk.test' },
                },
              },
            },
          },
          ...writeResponses,
          '409': errorResponse(
            'Active email already exists.',
            'EMAIL_EXISTS',
            'An active account already uses this email.',
          ),
          '429': responseRef('RateLimited'),
        },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Authentication'],
        operationId: 'login',
        summary: 'Log in and set the session cookie',
        description:
          'Execute this operation first using your existing account. A successful response sets a 24-hour HttpOnly cookie. Then execute GET /auth/me on this same page. The example account must already exist. Limited to 20 attempts per minute per IP.',
        security: [],
        parameters: [writeHeader],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: schemaRef('LoginRequest'),
              example: { email: 'sandeep@sliqdesk.test', password: 'SliqDesk123!' },
            },
          },
        },
        responses: {
          '200': {
            description: 'Credentials accepted. The browser saves the session cookie.',
            headers: {
              'Set-Cookie': {
                description:
                  'sliq_session; Path=/; HttpOnly; SameSite=Lax; 24-hour lifetime. Secure when COOKIE_SECURE=true. The raw token is never returned in JSON.',
                schema: { type: 'string' },
              },
            },
            content: {
              'application/json': { schema: schemaRef('Identity'), example: identityExample },
            },
          },
          ...writeResponses,
          '401': errorResponse(
            'Incorrect email or password.',
            'INVALID_CREDENTIALS',
            'Email or password is incorrect.',
          ),
          '429': responseRef('RateLimited'),
        },
      },
    },
    '/auth/me': {
      get: {
        tags: ['Authentication'],
        operationId: 'getCurrentUser',
        summary: 'Get the current user and organization',
        description:
          'Requires the cookie created by Login on this same page. The server reads the current role and active membership from PostgreSQL. Missing, expired, revoked or removed-user sessions return 401.',
        security: [{ cookieAuth: [] }],
        responses: {
          '200': {
            description: 'Current authenticated identity.',
            content: {
              'application/json': { schema: schemaRef('Identity'), example: identityExample },
            },
          },
          '401': errorResponse(
            'No valid session.',
            'UNAUTHENTICATED',
            'Please log in to continue.',
          ),
          '500': responseRef('InternalError'),
        },
      },
    },
    '/auth/logout': {
      post: {
        tags: ['Authentication'],
        operationId: 'logout',
        summary: 'Revoke the session and clear its cookie',
        description:
          'Send an empty JSON object. Returns 204 with no response body even if already logged out. GET /auth/me returns 401 afterward.',
        security: [],
        parameters: [writeHeader],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object' }, example: {} } },
        },
        responses: {
          '204': {
            description: 'Logged out. No response body.',
            headers: {
              'Set-Cookie': {
                description: 'Clears the sliq_session cookie.',
                schema: { type: 'string' },
              },
            },
          },
          ...writeResponses,
        },
      },
    },
  },
  components: {
    securitySchemes: {
      cookieAuth: {
        type: 'apiKey',
        in: 'cookie',
        name: 'sliq_session',
        description:
          'Obtained through Login. The browser manages this HttpOnly cookie. Execute Login on this same Swagger page; no manual Authorize value is needed.',
      },
    },
    parameters: {
      SliqRequest: {
        name: 'X-Sliq-Request',
        in: 'header',
        required: true,
        description: 'Required for JSON writes. Added automatically by this Swagger UI.',
        schema: { type: 'string', enum: ['1'], default: '1' },
      },
    },
    schemas: {
      SignupRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'organizationName', 'email', 'password'],
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 80 },
          organizationName: { type: 'string', minLength: 2, maxLength: 80 },
          email: { type: 'string', format: 'email', maxLength: 254 },
          password: {
            type: 'string',
            format: 'password',
            writeOnly: true,
            minLength: 10,
            maxLength: 128,
          },
        },
      },
      LoginRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email', maxLength: 254 },
          password: {
            type: 'string',
            format: 'password',
            writeOnly: true,
            minLength: 1,
            maxLength: 128,
          },
        },
      },
      Organization: {
        type: 'object',
        required: ['id', 'name'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          emailDomain: {
            type: 'string',
            nullable: true,
            example: 'sliqdesk.test',
            description:
              'Pinned from the signup Admin email. A convenience suffix, not domain verification or the authorization boundary.',
          },
        },
      },
      User: {
        type: 'object',
        required: ['id', 'orgId', 'name', 'email', 'role'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          orgId: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          email: { type: 'string', format: 'email' },
          role: { type: 'string', enum: ['admin', 'agent', 'viewer'] },
        },
      },
      Identity: {
        type: 'object',
        required: ['user', 'organization'],
        properties: { user: schemaRef('User'), organization: schemaRef('Organization') },
      },
      HealthResponse: {
        type: 'object',
        required: ['status', 'service', 'database'],
        properties: {
          status: { type: 'string', enum: ['ok'] },
          service: { type: 'string', enum: ['SliqDesk API'] },
          database: { type: 'string', enum: ['connected'] },
        },
      },
      ErrorResponse: {
        type: 'object',
        required: ['error'],
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message'],
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
              fields: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['field', 'message'],
                  properties: { field: { type: 'string' }, message: { type: 'string' } },
                },
              },
            },
          },
        },
      },
    },
    responses: {
      BadRequest: errorResponse(
        'Invalid input or malformed JSON. Validation errors also include error.fields.',
        'VALIDATION_ERROR',
        'Please check the submitted details.',
      ),
      InvalidRequest: errorResponse(
        'Missing custom header, non-JSON body or cross-site browser write.',
        'INVALID_REQUEST',
        'Send X-Sliq-Request: 1 and use application/json for request bodies.',
      ),
      PayloadTooLarge: errorResponse(
        'JSON body exceeds 32 KB.',
        'PAYLOAD_TOO_LARGE',
        'The request body is too large.',
      ),
      RateLimited: {
        ...errorResponse(
          'Too many attempts. Retry after the rate-limit window.',
          'RATE_LIMITED',
          'Too many attempts. Try again in a minute.',
        ),
        headers: {
          'Retry-After': { description: 'Seconds until retry.', schema: { type: 'integer' } },
        },
      },
      InternalError: errorResponse(
        'Unexpected server error. Check the API terminal for the underlying error.',
        'INTERNAL_ERROR',
        'An unexpected error occurred.',
      ),
    },
  },
};
