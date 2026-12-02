export type Schema = Record<string, unknown>;
export const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
export const json = (schema: Schema) => ({ 'application/json': { schema } });
export const body = (schema: Schema) => ({ required: true, content: json(schema) });
export const response = (description: string, schema: Schema) => ({
  description,
  content: json(schema),
});
export const failure = (description: string) => response(description, ref('ErrorResponse'));
export const security = [{ cookieAuth: [] }];
export const writeHeader = { $ref: '#/components/parameters/SliqRequest' };
export const idParameter = {
  name: 'id',
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
};
export const errors = {
  '400': failure('Invalid input.'),
  '401': failure('No valid session.'),
  '403': failure(
    'Your role, ticket assignment, or write-request headers do not permit this action.',
  ),
  '404': failure('Resource not found in your organization.'),
  '409': failure('Resource state conflicts with this operation.'),
  '413': failure('Request body exceeds 32 KB.'),
  '500': failure('Unexpected server error.'),
};
export const paging = [
  {
    name: 'page',
    in: 'query',
    schema: { type: 'integer', minimum: 1, maximum: 1_000_000, default: 1 },
  },
  {
    name: 'limit',
    in: 'query',
    schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
  },
];
