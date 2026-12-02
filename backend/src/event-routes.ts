import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Store } from './db.js';
import type { User } from './types.js';
import { authenticate, hashSessionToken, readSessionToken } from './sessions.js';

const cursorSchema = z
  .string()
  .refine(
    (value) => /^(0|[1-9][0-9]{0,18})$/.test(value) && BigInt(value) <= 9223372036854775807n,
    'Provide a valid non-negative event cursor.',
  );
const historySchema = z.strictObject({
  after: cursorSchema.default('0'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
const streamSchema = z.strictObject({ after: cursorSchema.default('0') });
interface SessionContext {
  user: User;
  token: string;
  tokenHash: string;
}
interface EventRecord {
  id: string;
  orgId: string;
  type: string;
  payload: Record<string, unknown>;
  createdAt: Date;
  ticketTitle: string | null;
}

export function createEventsRouter(store: Store) {
  const router = Router();
  async function requireSession(req: Request, res: Response): Promise<SessionContext | undefined> {
    const token = readSessionToken(req);
    const user = await authenticate(store, token);
    if (!token || !user) {
      res
        .status(401)
        .json({ error: { code: 'UNAUTHENTICATED', message: 'Please log in to continue.' } });
      return undefined;
    }
    return { user, token, tokenHash: hashSessionToken(token) };
  }
  async function head(orgId: string) {
    return (await store.get<{ cursor: string }>(
      'SELECT COALESCE(MAX(id), 0)::text AS cursor FROM events WHERE org_id=$1',
      orgId,
    ))!.cursor;
  }
  async function readEvents(
    context: SessionContext,
    after: string,
    limit: number,
    until: string,
    descending = false,
  ) {
    // Every read uses the CURRENT database role. A role demotion cannot retain a broad SSE scope.
    // A former assignee gets only a generic invalidation, never the reassigned ticket's details.
    return store.all<EventRecord>(
      `SELECT e.id::text AS id, e.org_id AS "orgId", e.created_at AS "createdAt",
        CASE WHEN u.role='agent' AND e.type<>'members.changed' AND t.assignee_id IS DISTINCT FROM u.id
          THEN 'ticket.access_changed' ELSE e.type END AS type,
        CASE WHEN u.role='agent' AND e.type<>'members.changed' AND t.assignee_id IS DISTINCT FROM u.id
          THEN '{}'::jsonb ELSE e.payload END AS payload,
        CASE WHEN u.role='agent' AND t.assignee_id IS DISTINCT FROM u.id THEN NULL ELSE t.title END AS "ticketTitle"
       FROM events e
       JOIN sessions s ON s.token_hash=$3 AND s.org_id=e.org_id
       JOIN users u ON u.id=s.user_id AND u.org_id=s.org_id
       LEFT JOIN tickets t ON t.id=(e.payload->>'ticketId')::uuid AND t.org_id=e.org_id
       WHERE u.id=$1 AND u.org_id=$2 AND u.removed_at IS NULL AND s.expires_at>clock_timestamp()
         AND e.org_id=$2 AND e.id>$4::bigint AND e.id<=$6::bigint
         AND ((e.type='members.changed' AND (u.role='admin' OR e.payload->>'memberId'=u.id::text))
           OR (e.type<>'members.changed' AND (u.role IN ('admin','viewer') OR
             (u.role='agent' AND (t.assignee_id=u.id OR
               (e.type='ticket.updated' AND e.payload->>'previousAssigneeId'=u.id::text))))))
       ORDER BY e.id ${descending ? 'DESC' : 'ASC'} LIMIT $5`,
      context.user.id,
      context.user.orgId,
      context.tokenHash,
      after,
      limit,
      until,
    );
  }
  const maxCursor = (a: string, b: string) => (BigInt(a) > BigInt(b) ? a : b);

  router.get('/', async (req, res) => {
    const session = await requireSession(req, res);
    if (!session) return;
    const context: SessionContext = session;
    const input = historySchema.parse(req.query);
    const until = await head(context.user.orgId);
    const events = await readEvents(context, input.after, input.limit, until);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      events,
      nextCursor: events.length === input.limit ? events.at(-1)!.id : maxCursor(input.after, until),
    });
  });

  router.get('/recent', async (req, res) => {
    const session = await requireSession(req, res);
    if (!session) return;
    const context: SessionContext = session;
    const cursor = await head(context.user.orgId);
    const events = await readEvents(context, '0', 50, cursor, true);
    const notifications = await store.all(
      `SELECT e.id::text AS id, t.id AS "ticketId", t.title, e.payload->>'priority' AS priority, e.created_at AS "createdAt"
       FROM events e JOIN tickets t ON t.id=(e.payload->>'ticketId')::uuid AND t.org_id=e.org_id
       JOIN sessions s ON s.token_hash=$3 AND s.org_id=e.org_id
       JOIN users u ON u.id=s.user_id AND u.org_id=s.org_id
       WHERE e.org_id=$1 AND u.id=$2 AND e.type='ticket.overdue' AND e.id<=$4::bigint
         AND u.removed_at IS NULL AND s.expires_at>clock_timestamp()
         AND (u.role IN ('admin','viewer') OR t.assignee_id=u.id)
       ORDER BY e.id DESC LIMIT 20`,
      context.user.orgId,
      context.user.id,
      context.tokenHash,
      cursor,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({ events, notifications, cursor });
  });

  router.get('/stream', async (req, res) => {
    const session = await requireSession(req, res);
    if (!session) return;
    const context: SessionContext = session;
    const input = streamSchema.parse(req.query);
    let cursor = cursorSchema.parse(req.get('Last-Event-ID') ?? input.after);
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastWrite = Date.now();
    function stop() {
      closed = true;
      if (timer) clearTimeout(timer);
    }
    function send(frame: string) {
      if (closed || res.destroyed || res.writableEnded) {
        stop();
        return false;
      }
      if (!res.write(frame)) {
        stop();
        res.destroy();
        return false;
      }
      lastWrite = Date.now();
      return true;
    }
    res.once('close', stop);
    res.once('error', stop);
    res.status(200).set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.socket?.setKeepAlive(true);
    res.flushHeaders();
    if (!send('retry: 2000\n\n')) return;
    if (!send(`event: ready\ndata: ${JSON.stringify({ orgId: context.user.orgId })}\n\n`)) return;
    async function poll() {
      let count = 0;
      try {
        if (closed) return;
        const current = await authenticate(store, context.token);
        if (!current || current.id !== context.user.id || current.orgId !== context.user.orgId) {
          send('event: session.expired\ndata: {}\n\n');
          stop();
          if (!res.destroyed) res.end();
          return;
        }
        context.user = current;
        // Capture the upper cursor BEFORE reading: advancing over filtered events cannot skip a new visible commit.
        const until = await head(context.user.orgId);
        const events = await readEvents(context, cursor, 100, until);
        count = events.length;
        for (const event of events) {
          if (!send(`id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`))
            return;
          cursor = event.id;
        }
        if (count < 100) cursor = maxCursor(cursor, until);
        if (Date.now() - lastWrite >= 15_000) send(': heartbeat\n\n');
      } catch (error) {
        console.error(
          'Event stream failed:',
          error instanceof Error ? error.message : 'Unknown error',
        );
        stop();
        if (!res.destroyed) res.end();
      } finally {
        if (!closed) timer = setTimeout(poll, count === 100 ? 0 : 1000);
      }
    }
    await poll();
  });
  return router;
}
