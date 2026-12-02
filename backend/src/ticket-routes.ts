import { randomUUID } from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { Store } from './db.js';
import type { User } from './types.js';
import { authenticate, readSessionToken } from './sessions.js';
import { readSlaSettings } from './sla.js';
import {
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  TICKET_TRANSITIONS,
  type Ticket,
  type TicketComment,
} from './ticket-types.js';

const titleSchema = z.string().trim().min(3).max(160);
const descriptionSchema = z.string().trim().min(1).max(10_000);
const assigneeSchema = z.uuid().nullable();
const createSchema = z.strictObject({
  title: titleSchema,
  description: descriptionSchema,
  priority: z.enum(TICKET_PRIORITIES).default('medium'),
  assigneeId: assigneeSchema.optional(),
});
const updateSchema = z
  .strictObject({
    title: titleSchema.optional(),
    description: descriptionSchema.optional(),
    status: z.enum(TICKET_STATUSES).optional(),
    priority: z.enum(TICKET_PRIORITIES).optional(),
    assigneeId: assigneeSchema.optional(),
    expectedUpdatedAt: z.iso.datetime({ offset: true }).optional(),
  })
  .refine(
    (input) => Object.keys(input).some((key) => key !== 'expectedUpdatedAt'),
    'Provide at least one field to update.',
  );
const commentSchema = z.strictObject({ body: z.string().trim().min(1).max(5_000) });
const pageFields = {
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};
const paginationSchema = z.strictObject(pageFields);
const listSchema = z.strictObject({
  ...pageFields,
  status: z.enum(TICKET_STATUSES).optional(),
  priority: z.enum(TICKET_PRIORITIES).optional(),
  assignee: z.union([z.literal('unassigned'), z.uuid()]).optional(),
  search: z.string().trim().max(200).optional(),
  overdue: z.enum(['true', 'false']).optional(),
});
const ticketColumns = `t.id, t.org_id AS "orgId", t.title, t.description, t.status, t.priority,
  t.assignee_id AS "assigneeId", t.created_by AS "createdById", t.created_at AS "createdAt",
  t.updated_at AS "updatedAt", t.first_response_at AS "firstResponseAt", t.overdue, t.overdue_at AS "overdueAt",
  (SELECT name FROM users a WHERE a.id = t.assignee_id AND a.org_id = t.org_id) AS "assigneeName",
  (SELECT name FROM users a WHERE a.id = t.created_by AND a.org_id = t.org_id) AS "creatorName",
  (SELECT COUNT(*)::int FROM comments c WHERE c.ticket_id = t.id AND c.org_id = t.org_id) AS "commentCount"`;
const commentColumns = `c.id, c.org_id AS "orgId", c.ticket_id AS "ticketId", c.author_id AS "authorId",
  c.author_role AS "authorRole", c.body, c.created_at AS "createdAt"`;

class TicketError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
const pagination = (page: number, limit: number, total: number) => ({
  page,
  limit,
  total,
  totalPages: Math.ceil(total / limit),
});

export function createTicketsRouter(store: Store) {
  const router = Router();
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  async function requireUser(req: Request): Promise<User> {
    const user = await authenticate(store, readSessionToken(req));
    if (!user) throw new TicketError(401, 'UNAUTHENTICATED', 'Please log in to continue.');
    return user;
  }

  async function withWriter<T>(
    req: Request,
    work: (client: PoolClient, actor: User) => Promise<T>,
  ) {
    const sessionUser = await requireUser(req);
    return store.transaction(async (client) => {
      await client.query('SELECT id FROM organizations WHERE id = $1 FOR UPDATE', [
        sessionUser.orgId,
      ]);
      const result = await client.query<User>(
        `SELECT id, org_id AS "orgId", name, email, role FROM users
         WHERE id = $1 AND org_id = $2 AND removed_at IS NULL`,
        [sessionUser.id, sessionUser.orgId],
      );
      const actor = result.rows[0];
      if (!actor) throw new TicketError(401, 'UNAUTHENTICATED', 'Please log in to continue.');
      return work(client, actor);
    });
  }

  async function findTicket(client: PoolClient, actor: User, id: string) {
    const result = await client.query<Ticket>(
      `SELECT ${ticketColumns} FROM tickets t WHERE t.id = $1 AND t.org_id = $2 AND ($3::boolean OR t.assignee_id = $4) FOR UPDATE`,
      [id, actor.orgId, actor.role !== 'agent', actor.id],
    );
    if (!result.rows[0]) throw new TicketError(404, 'TICKET_NOT_FOUND', 'Ticket not found.');
    return result.rows[0];
  }

  async function validateAssignee(client: PoolClient, orgId: string, id: string | null) {
    if (id === null) return;
    const result = await client.query(
      "SELECT id FROM users WHERE id = $1 AND org_id = $2 AND removed_at IS NULL AND role IN ('admin', 'agent')",
      [id, orgId],
    );
    if (!result.rows[0])
      throw new TicketError(
        400,
        'ASSIGNEE_NOT_AVAILABLE',
        'Choose an active Admin or Agent from your organization.',
      );
  }

  function assertOpenForChanges(ticket: Ticket) {
    if (ticket.status === 'closed')
      throw new TicketError(409, 'TICKET_CLOSED', 'Closed tickets cannot be changed.');
  }

  router.get('/', async (req, res) => {
    const actor = await requireUser(req);
    const input = listSchema.parse(req.query);
    const values: unknown[] = [actor.orgId];
    const conditions = ['t.org_id = $1'];
    if (actor.role === 'agent') {
      values.push(actor.id);
      conditions.push(`t.assignee_id = $${values.length}`);
    }
    function parameter(value: unknown) {
      values.push(value);
      return `$${values.length}`;
    }
    if (input.status) conditions.push(`t.status = ${parameter(input.status)}`);
    if (input.priority) conditions.push(`t.priority = ${parameter(input.priority)}`);
    if (input.assignee === 'unassigned') conditions.push('t.assignee_id IS NULL');
    else if (input.assignee) conditions.push(`t.assignee_id = ${parameter(input.assignee)}`);
    if (input.overdue) conditions.push(`t.overdue = ${parameter(input.overdue === 'true')}`);
    if (input.search) {
      const value = parameter(`%${input.search}%`);
      conditions.push(`(t.title ILIKE ${value} OR t.description ILIKE ${value})`);
    }
    const where = conditions.join(' AND ');
    const count = await store.get<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM tickets t WHERE ${where}`,
      ...values,
    );
    const tickets = await store.all<Ticket>(
      `SELECT ${ticketColumns} FROM tickets t WHERE ${where}
       ORDER BY t.overdue DESC, t.created_at DESC, t.id DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      ...values,
      input.limit,
      (input.page - 1) * input.limit,
    );
    res.json({ tickets, pagination: pagination(input.page, input.limit, count!.total) });
  });

  router.post('/', async (req, res) => {
    const ticket = await withWriter(req, async (client, actor) => {
      if (actor.role === 'agent')
        throw new TicketError(403, 'FORBIDDEN', 'Only Admins and Viewers can create tickets.');
      const input = createSchema.parse(req.body);
      if (actor.role === 'viewer' && input.assigneeId != null)
        throw new TicketError(403, 'ASSIGNMENT_FORBIDDEN', 'An Admin will assign the ticket.');
      const assigneeId = input.assigneeId ?? null;
      await validateAssignee(client, actor.orgId, assigneeId);
      return (
        await client.query<Ticket>(
          `INSERT INTO tickets AS t (id, org_id, title, description, priority, assignee_id, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${ticketColumns}`,
          [
            randomUUID(),
            actor.orgId,
            input.title,
            input.description,
            input.priority,
            assigneeId,
            actor.id,
          ],
        )
      ).rows[0];
    });
    res.status(201).json({ ticket });
  });

  router.get('/stats', async (req, res) => {
    const actor = await requireUser(req);
    const stats = await store.get<{
      total: number;
      open: number;
      in_progress: number;
      resolved: number;
      closed: number;
      overdue: number;
      mine: number;
    }>(
      `SELECT COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE status = 'open')::int AS open,
        COUNT(*) FILTER (WHERE status = 'in_progress')::int AS in_progress,
        COUNT(*) FILTER (WHERE status = 'resolved')::int AS resolved,
        COUNT(*) FILTER (WHERE status = 'closed')::int AS closed,
        COUNT(*) FILTER (WHERE overdue = TRUE)::int AS overdue,
        COUNT(*) FILTER (WHERE assignee_id = $2)::int AS mine
       FROM tickets WHERE org_id = $1 AND ($3::boolean OR assignee_id = $2)`,
      actor.orgId,
      actor.id,
      actor.role !== 'agent',
    );
    res.json({ ...stats, responseTargetSeconds: readSlaSettings().timeoutSeconds });
  });

  router.get('/assignees', async (req, res) => {
    const actor = await requireUser(req);
    const assignees = await store.all<{ id: string; name: string; role: 'admin' | 'agent' }>(
      "SELECT id, name, role FROM users WHERE org_id = $1 AND removed_at IS NULL AND role IN ('admin', 'agent') AND ($2::boolean OR id = $3) ORDER BY name, id",
      actor.orgId,
      actor.role !== 'agent',
      actor.id,
    );
    res.json({ assignees });
  });

  router.get('/:id', async (req, res) => {
    const actor = await requireUser(req);
    const id = z.uuid().parse(req.params.id);
    const ticket = await store.get<Ticket>(
      `SELECT ${ticketColumns} FROM tickets t WHERE t.id = $1 AND t.org_id = $2 AND ($3::boolean OR t.assignee_id = $4)`,
      id,
      actor.orgId,
      actor.role !== 'agent',
      actor.id,
    );
    if (!ticket) throw new TicketError(404, 'TICKET_NOT_FOUND', 'Ticket not found.');
    res.json({ ticket });
  });

  router.patch('/:id', async (req, res) => {
    const ticket = await withWriter(req, async (client, actor) => {
      if (actor.role === 'viewer')
        throw new TicketError(
          403,
          'FORBIDDEN',
          'Viewers can create and read tickets but cannot update them.',
        );
      const id = z.uuid().parse(req.params.id);
      const input = updateSchema.parse(req.body);
      const existing = await findTicket(client, actor, id);
      if (
        actor.role !== 'admin' &&
        input.assigneeId !== undefined &&
        input.assigneeId !== existing.assigneeId
      )
        throw new TicketError(
          403,
          'ASSIGNMENT_FORBIDDEN',
          'Only Admins can change ticket assignments.',
        );
      assertOpenForChanges(existing);
      if (
        existing.status === 'resolved' &&
        input.status !== undefined &&
        input.status !== existing.status &&
        actor.role !== 'admin'
      ) {
        throw new TicketError(
          403,
          'RESOLVED_STATUS_FORBIDDEN',
          'Only an Admin can change the status of a resolved ticket.',
        );
      }
      if (
        input.status !== undefined &&
        input.status !== existing.status &&
        actor.role !== 'admin' &&
        existing.assigneeId !== actor.id
      ) {
        throw new TicketError(
          403,
          'STATUS_FORBIDDEN',
          'Only an Admin or the current assignee can change status. Assign this ticket first.',
        );
      }
      if (
        input.expectedUpdatedAt &&
        new Date(input.expectedUpdatedAt).getTime() !== existing.updatedAt.getTime()
      ) {
        throw new TicketError(
          409,
          'TICKET_CHANGED',
          'This ticket was updated by another teammate. Reload the latest version.',
        );
      }
      if (
        input.status &&
        input.status !== existing.status &&
        !TICKET_TRANSITIONS[existing.status].includes(input.status)
      ) {
        throw new TicketError(
          409,
          'INVALID_STATUS_TRANSITION',
          `Cannot change ${existing.status} to ${input.status}.`,
        );
      }
      const changeAssignee = input.assigneeId !== undefined;
      if (changeAssignee) await validateAssignee(client, actor.orgId, input.assigneeId ?? null);
      return (
        await client.query<Ticket>(
          `UPDATE tickets AS t SET title = COALESCE($1, t.title), description = COALESCE($2, t.description),
         status = COALESCE($3, t.status), priority = COALESCE($4, t.priority),
         assignee_id = CASE WHEN $5::boolean THEN $6::uuid ELSE t.assignee_id END,
         updated_at = clock_timestamp() WHERE t.id = $7 AND t.org_id = $8 RETURNING ${ticketColumns}`,
          [
            input.title ?? null,
            input.description ?? null,
            input.status ?? null,
            input.priority ?? null,
            changeAssignee,
            input.assigneeId ?? null,
            id,
            actor.orgId,
          ],
        )
      ).rows[0];
    });
    res.json({ ticket });
  });

  router.get('/:id/comments', async (req, res) => {
    const actor = await requireUser(req);
    const id = z.uuid().parse(req.params.id);
    const input = paginationSchema.parse(req.query);
    const ticket = await store.get<{ id: string }>(
      'SELECT id FROM tickets WHERE id = $1 AND org_id = $2 AND ($3::boolean OR assignee_id = $4)',
      id,
      actor.orgId,
      actor.role !== 'agent',
      actor.id,
    );
    if (!ticket) throw new TicketError(404, 'TICKET_NOT_FOUND', 'Ticket not found.');
    const count = await store.get<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM comments c WHERE ticket_id = $1 AND org_id = $2
       AND EXISTS (SELECT 1 FROM tickets t WHERE t.id=c.ticket_id AND t.org_id=c.org_id AND ($3::boolean OR t.assignee_id=$4))`,
      id,
      actor.orgId,
      actor.role !== 'agent',
      actor.id,
    );
    const comments = await store.all<TicketComment>(
      `SELECT ${commentColumns}, u.name AS "authorName" FROM comments c
       JOIN users u ON u.id = c.author_id AND u.org_id = c.org_id
       WHERE c.ticket_id = $1 AND c.org_id = $2
         AND EXISTS (SELECT 1 FROM tickets t WHERE t.id=c.ticket_id AND t.org_id=c.org_id AND ($5::boolean OR t.assignee_id=$6))
       ORDER BY c.created_at, c.id LIMIT $3 OFFSET $4`,
      id,
      actor.orgId,
      input.limit,
      (input.page - 1) * input.limit,
      actor.role !== 'agent',
      actor.id,
    );
    res.json({ comments, pagination: pagination(input.page, input.limit, count!.total) });
  });

  router.post('/:id/comments', async (req, res) => {
    const comment = await withWriter(req, async (client, actor) => {
      if (actor.role === 'viewer')
        throw new TicketError(403, 'FORBIDDEN', 'Viewers cannot add comments.');
      const id = z.uuid().parse(req.params.id);
      const input = commentSchema.parse(req.body);
      assertOpenForChanges(await findTicket(client, actor, id));
      const created = (
        await client.query<Omit<TicketComment, 'authorName'>>(
          `INSERT INTO comments AS c (id, org_id, ticket_id, author_id, author_role, body)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${commentColumns}`,
          [randomUUID(), actor.orgId, id, actor.id, actor.role, input.body],
        )
      ).rows[0];
      await client.query(
        `UPDATE tickets SET first_response_at = COALESCE(first_response_at, $3::timestamptz), updated_at = clock_timestamp()
         WHERE id = $1 AND org_id = $2`,
        [id, actor.orgId, created.createdAt],
      );
      return { ...created, authorName: actor.name };
    });
    res.status(201).json({ comment });
  });

  router.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (error instanceof TicketError) {
      res.status(error.status).json({ error: { code: error.code, message: error.message } });
      return;
    }
    next(error);
  });
  return router;
}
