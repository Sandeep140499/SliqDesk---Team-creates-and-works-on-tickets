import { randomUUID } from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { Store } from './db.js';
import type { User } from './types.js';
import { hashPassword } from './password.js';
import { authenticate, readSessionToken, sessionCookieOptions } from './sessions.js';

const memberSchema = z
  .strictObject({
    name: z.string().trim().min(2).max(80),
    username: z
      .string()
      .trim()
      .toLowerCase()
      .min(1)
      .max(64)
      .regex(/^[a-z0-9](?:[a-z0-9._+-]*[a-z0-9])?$/)
      .optional(),
    email: z.string().trim().max(254).toLowerCase().pipe(z.email()).optional(),
    password: z.string().min(10).max(128),
    role: z.enum(['admin', 'agent', 'viewer']),
  })
  .refine(
    (value) => Boolean(value.username) !== Boolean(value.email),
    'Provide a username, or a legacy email, but not both.',
  );
const roleSchema = z.strictObject({ role: z.enum(['admin', 'agent', 'viewer']) });
const passwordSchema = z.strictObject({ password: z.string().min(10).max(128) });
const columns = 'id, org_id AS "orgId", name, email, role';

class MemberError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function createMembersRouter(store: Store) {
  const router = Router();
  const passwordResetLimiter = rateLimit({
    windowMs: 60_000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      error: { code: 'RATE_LIMITED', message: 'Too many password resets. Try again in a minute.' },
    },
  });
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  async function requireAdmin(req: Request): Promise<User> {
    const actor = await authenticate(store, readSessionToken(req));
    if (!actor) throw new MemberError(401, 'UNAUTHENTICATED', 'Please log in to continue.');
    if (actor.role !== 'admin')
      throw new MemberError(403, 'FORBIDDEN', 'Only Admins can manage members.');
    return actor;
  }

  async function withAdmin<T>(actor: User, work: (client: PoolClient) => Promise<T>) {
    return store.transaction(async (client) => {
      await client.query('SELECT id FROM organizations WHERE id = $1 FOR UPDATE', [actor.orgId]);
      const current = await client.query<{ role: User['role'] }>(
        'SELECT role FROM users WHERE id = $1 AND org_id = $2 AND removed_at IS NULL',
        [actor.id, actor.orgId],
      );
      if (!current.rows[0])
        throw new MemberError(401, 'UNAUTHENTICATED', 'Please log in to continue.');
      if (current.rows[0].role !== 'admin')
        throw new MemberError(403, 'FORBIDDEN', 'Only Admins can manage members.');
      return work(client);
    });
  }

  async function findMember(client: PoolClient, orgId: string, id: string) {
    const result = await client.query<User>(
      `SELECT ${columns} FROM users WHERE id = $1 AND org_id = $2 AND removed_at IS NULL`,
      [id, orgId],
    );
    if (!result.rows[0]) throw new MemberError(404, 'MEMBER_NOT_FOUND', 'Member not found.');
    return result.rows[0];
  }

  async function protectLastAdmin(client: PoolClient, orgId: string) {
    const result = await client.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM users WHERE org_id = $1 AND role = 'admin' AND removed_at IS NULL",
      [orgId],
    );
    if (result.rows[0].count <= 1)
      throw new MemberError(409, 'LAST_ADMIN', 'The organization must retain at least one Admin.');
  }

  router.get('/', async (req, res) => {
    const actor = await requireAdmin(req);
    const members = await withAdmin(
      actor,
      async (client) =>
        (
          await client.query<User>(
            `SELECT ${columns} FROM users WHERE org_id = $1 AND removed_at IS NULL ORDER BY created_at, id`,
            [actor.orgId],
          )
        ).rows,
    );
    res.json({ members });
  });

  router.post('/', async (req, res) => {
    const actor = await requireAdmin(req);
    const input = memberSchema.parse(req.body);
    const passwordHash = await hashPassword(input.password);
    const member = await withAdmin(actor, async (client) => {
      const organization = await client.query<{ domain: string | null }>(
        'SELECT email_domain AS domain FROM organizations WHERE id = $1',
        [actor.orgId],
      );
      const domain = organization.rows[0]?.domain;
      if (!domain)
        throw new MemberError(
          409,
          'COMPANY_DOMAIN_MISSING',
          'The company email domain is not configured.',
        );
      if (input.email && input.email.split('@')[1] !== domain)
        throw new MemberError(
          400,
          'EMAIL_DOMAIN_MISMATCH',
          'Use a username within your company email domain.',
        );
      const username = input.username ?? input.email!.split('@')[0];
      const email = z.string().max(254).pipe(z.email()).parse(`${username}@${domain}`);
      return (
        await client.query<User>(
          `INSERT INTO users (id, org_id, name, email, password_hash, role)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${columns}`,
          [randomUUID(), actor.orgId, input.name, email, passwordHash, input.role],
        )
      ).rows[0];
    });
    res.status(201).json({ member });
  });

  router.patch('/:id/role', async (req, res) => {
    const actor = await requireAdmin(req);
    const id = z.uuid().parse(req.params.id);
    const input = roleSchema.parse(req.body);
    const member = await withAdmin(actor, async (client) => {
      const existing = await findMember(client, actor.orgId, id);
      if (existing.role === 'admin' && input.role !== 'admin')
        await protectLastAdmin(client, actor.orgId);
      return (
        await client.query<User>(
          `UPDATE users SET role = $1 WHERE id = $2 AND org_id = $3 AND removed_at IS NULL RETURNING ${columns}`,
          [input.role, id, actor.orgId],
        )
      ).rows[0];
    });
    res.json({ member });
  });

  router.patch('/:id/password', passwordResetLimiter, async (req, res) => {
    const actor = await requireAdmin(req);
    const id = z.uuid().parse(req.params.id);
    const input = passwordSchema.parse(req.body);
    if (id === actor.id)
      throw new MemberError(409, 'SELF_PASSWORD_RESET', 'Use another Admin to reset this account.');
    const passwordHash = await hashPassword(input.password);
    await withAdmin(actor, async (client) => {
      await findMember(client, actor.orgId, id);
      await client.query(
        'UPDATE users SET password_hash = $1 WHERE id = $2 AND org_id = $3 AND removed_at IS NULL',
        [passwordHash, id, actor.orgId],
      );
      await client.query('DELETE FROM sessions WHERE user_id = $1 AND org_id = $2', [
        id,
        actor.orgId,
      ]);
    });
    res.status(204).end();
  });

  router.delete('/:id', async (req, res) => {
    const actor = await requireAdmin(req);
    const id = z.uuid().parse(req.params.id);
    await withAdmin(actor, async (client) => {
      const existing = await findMember(client, actor.orgId, id);
      if (existing.role === 'admin') await protectLastAdmin(client, actor.orgId);
      await client.query('UPDATE users SET removed_at = NOW() WHERE id = $1 AND org_id = $2', [
        id,
        actor.orgId,
      ]);
      await client.query('DELETE FROM sessions WHERE user_id = $1 AND org_id = $2', [
        id,
        actor.orgId,
      ]);
    });
    if (id === actor.id) res.clearCookie('sliq_session', sessionCookieOptions);
    res.status(204).end();
  });

  router.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (error instanceof MemberError) {
      res.status(error.status).json({ error: { code: error.code, message: error.message } });
      return;
    }
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '23505' &&
      'constraint' in error &&
      error.constraint === 'active_email'
    ) {
      res.status(409).json({
        error: { code: 'EMAIL_EXISTS', message: 'An active account already uses this email.' },
      });
      return;
    }
    next(error);
  });
  return router;
}
