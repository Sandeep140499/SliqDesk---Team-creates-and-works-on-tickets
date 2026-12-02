import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { Store } from './db.js';
import type { Organization, User } from './types.js';
import { hashPassword, verifyPassword } from './password.js';
import {
  authenticate,
  hashSessionToken,
  issueSession,
  readSessionToken,
  sessionCookieOptions,
} from './sessions.js';

const emailSchema = z.string().trim().max(254).toLowerCase().pipe(z.email());

const signupSchema = z.strictObject({
  name: z.string().trim().min(2).max(80),
  organizationName: z.string().trim().min(2).max(80),
  email: emailSchema,
  password: z.string().min(10).max(128),
});

const loginSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1).max(128),
});

function isEmailConflict(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23505' &&
    'constraint' in error &&
    error.constraint === 'active_email'
  );
}

export function createAuthRouter(store: Store) {
  const router = Router();

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  const signupLimiter = rateLimit({
    windowMs: 60_000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many attempts. Try again in a minute.',
      },
    },
  });

  const loginLimiter = rateLimit({
    windowMs: 60_000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many attempts. Try again in a minute.',
      },
    },
  });

  router.post('/signup', signupLimiter, async (req, res) => {
    const input = signupSchema.parse(req.body);
    const passwordHash = await hashPassword(input.password);

    try {
      const result = await store.transaction(async (client) => {
        const organizationId = randomUUID();
        const organizationResult = await client.query<Organization>(
          `INSERT INTO organizations (id, name, email_domain)
           VALUES ($1, $2, $3) RETURNING id, name, email_domain AS "emailDomain"`,
          [organizationId, input.organizationName, input.email.split('@')[1]],
        );
        const userResult = await client.query<User>(
          `INSERT INTO users (id, org_id, name, email, password_hash, role)
           VALUES ($1, $2, $3, $4, $5, 'admin')
           RETURNING id, org_id AS "orgId", name, email, role`,
          [randomUUID(), organizationId, input.name, input.email, passwordHash],
        );
        return {
          organization: organizationResult.rows[0],
          user: userResult.rows[0],
        };
      });
      res.status(201).json(result);
    } catch (error) {
      if (isEmailConflict(error)) {
        res.status(409).json({
          error: {
            code: 'EMAIL_EXISTS',
            message: 'An active account already uses this email.',
          },
        });
        return;
      }
      throw error;
    }
  });

  router.post('/login', loginLimiter, async (req, res) => {
    const input = loginSchema.parse(req.body);
    const candidate = await store.get<User & { passwordHash: string }>(
      `SELECT id, org_id AS "orgId", name, email, role,
              password_hash AS "passwordHash"
       FROM users WHERE lower(email) = $1 AND removed_at IS NULL`,
      input.email,
    );
    const validPassword = await verifyPassword(input.password, candidate?.passwordHash ?? '');

    let user: User | undefined;
    if (candidate && validPassword) {
      user = await store.get<User>(
        `SELECT id, org_id AS "orgId", name, email, role
         FROM users WHERE id = $1 AND org_id = $2 AND removed_at IS NULL`,
        candidate.id,
        candidate.orgId,
      );
    }

    if (!user) {
      res.status(401).json({
        error: {
          code: 'INVALID_CREDENTIALS',
          message: 'Email or password is incorrect.',
        },
      });
      return;
    }

    const organization = await store.get<Organization>(
      'SELECT id, name, email_domain AS "emailDomain" FROM organizations WHERE id = $1',
      user.orgId,
    );
    await issueSession(store, user, res);
    res.json({ user, organization });
  });

  router.get('/me', async (req, res) => {
    const user = await authenticate(store, readSessionToken(req));
    if (!user) {
      res.status(401).json({
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Please log in to continue.',
        },
      });
      return;
    }
    const organization = await store.get<Organization>(
      'SELECT id, name, email_domain AS "emailDomain" FROM organizations WHERE id = $1',
      user.orgId,
    );
    res.json({ user, organization });
  });

  router.post('/logout', async (req, res) => {
    const token = readSessionToken(req);
    if (token) {
      await store.run('DELETE FROM sessions WHERE token_hash = $1', hashSessionToken(token));
    }
    res.clearCookie('sliq_session', sessionCookieOptions);
    res.status(204).end();
  });

  return router;
}
