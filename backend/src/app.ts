import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { ZodError } from 'zod';
import type { Store } from './db.js';
import { createAuthRouter } from './auth-routes.js';
import { createMembersRouter } from './members-routes.js';
import { createTicketsRouter } from './ticket-routes.js';
import { createEventsRouter } from './event-routes.js';
import { config } from './config.js';
import { apiDocument as openApiDocument } from './api-document.js';

export function createApp(store: Store) {
  const app = express();
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // Local HTTP docs must not request their assets over HTTPS.
          'upgrade-insecure-requests': config.cookieSecure ? [] : null,
        },
      },
    }),
  );

  app.use('/api', (req, res, next) => {
    const isWrite = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
    // DELETE normally has no body (including requests made by Swagger UI).
    // All writes still require the custom header; actual bodies must be JSON.
    const requiresJson =
      req.method !== 'DELETE' ||
      Number(req.get('Content-Length') ?? 0) > 0 ||
      req.get('Transfer-Encoding') !== undefined;
    if (
      isWrite &&
      (req.get('Sec-Fetch-Site') === 'cross-site' ||
        (requiresJson && !req.is('application/json')) ||
        req.get('X-Sliq-Request') !== '1')
    ) {
      res.status(403).json({
        error: {
          code: 'INVALID_REQUEST',
          message: 'Send X-Sliq-Request: 1 and use application/json for request bodies.',
        },
      });
      return;
    }
    next();
  });

  app.use(express.json({ limit: '32kb' }));

  app.get('/api/openapi.json', (_req, res) => {
    res.json(openApiDocument);
  });

  app.use(
    '/api/docs',
    swaggerUi.serve,
    swaggerUi.setup(openApiDocument, {
      customSiteTitle: 'SliqDesk API Explorer',
      swaggerOptions: {
        validatorUrl: null,
        withCredentials: true,
        displayRequestDuration: true,
        docExpansion: 'list',
        requestInterceptor: (request: { headers?: Record<string, string> }) => {
          // This function is serialized for the browser; keep it self-contained.
          request.headers = request.headers ?? {};
          request.headers['X-Sliq-Request'] = '1';
          return request;
        },
      },
    }),
  );

  app.get('/api/health', async (_req, res) => {
    try {
      await store.get('SELECT 1');
      res.json({ status: 'ok', service: 'SliqDesk API', database: 'connected' });
    } catch {
      res.status(503).json({ status: 'error', database: 'unavailable' });
    }
  });

  app.use('/api/auth', createAuthRouter(store));
  app.use('/api/members', createMembersRouter(store));
  app.use('/api/tickets', createTicketsRouter(store));
  app.use('/api/events', createEventsRouter(store));

  app.use('/api', (_req, res) => {
    res.status(404).json({
      error: { code: 'NOT_FOUND', message: 'Endpoint not found.' },
    });
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof ZodError) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Please check the submitted details.',
          fields: error.issues.map((issue) => ({
            field: issue.path.join('.'),
            message: issue.message,
          })),
        },
      });
      return;
    }
    if (error instanceof SyntaxError && 'body' in error) {
      res.status(400).json({
        error: { code: 'INVALID_JSON', message: 'The request body must be valid JSON.' },
      });
      return;
    }
    if (
      typeof error === 'object' &&
      error !== null &&
      'type' in error &&
      error.type === 'entity.too.large'
    ) {
      res.status(413).json({
        error: { code: 'PAYLOAD_TOO_LARGE', message: 'The request body is too large.' },
      });
      return;
    }
    console.error('Request failed:', error instanceof Error ? error.message : 'Unknown error');
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' },
    });
  });

  return app;
}
