import type { Session } from '../../src/Auth';
import type { Comment, EventSnapshot, Ticket, User } from '../../src/types';

export const admin: User = {
  id: 'a2000000-0000-4000-8000-000000000001',
  orgId: 'a1000000-0000-4000-8000-000000000001',
  name: 'Alex Morgan',
  email: 'admin@acme.test',
  role: 'admin',
};
export const agent: User = {
  ...admin,
  id: 'a2000000-0000-4000-8000-000000000002',
  name: 'Jamie Chen',
  email: 'agent@acme.test',
  role: 'agent',
};
export const viewer: User = {
  ...admin,
  id: 'a2000000-0000-4000-8000-000000000003',
  name: 'Taylor Reed',
  email: 'viewer@acme.test',
  role: 'viewer',
};
export const sample: Ticket = {
  id: 'a3000000-0000-4000-8000-000000000001',
  orgId: admin.orgId,
  title: 'Checkout needs a helpful reply',
  description: 'The welcome discount fails at checkout.',
  status: 'open',
  priority: 'high',
  assigneeId: null,
  assigneeName: null,
  createdById: admin.id,
  creatorName: admin.name,
  createdAt: new Date().toISOString(),
  updatedAt: '2026-12-02T08:00:00.000Z',
  firstResponseAt: null,
  overdue: false,
  overdueAt: null,
  commentCount: 0,
};
export interface RequestRecord {
  path: string;
  method: string;
  body: Record<string, unknown>;
}
export function fixture(user: User = admin) {
  const state = {
    session: {
      user,
      organization: { id: user.orgId, name: 'Acme Studio', emailDomain: 'acme.test' },
    } as Session,
    members: [admin, agent, viewer],
    tickets: [
      structuredClone(
        user.role === 'agent'
          ? { ...sample, assigneeId: user.id, assigneeName: user.name }
          : sample,
      ),
    ],
    comments: [] as Comment[],
    recent: { events: [], notifications: [], cursor: '0' } as EventSnapshot,
    total: 1,
    requests: [] as RequestRecord[],
    failStartup: false,
    stale: false,
  };
  globalThis.fetch = async (input, init) => {
    if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const url = new URL(String(input), 'http://localhost:5173');
    const path = url.pathname.replace(/^\/api/, '');
    const method = init?.method ?? 'GET';
    const body: Record<string, unknown> = init?.body ? JSON.parse(String(init.body)) : {};
    state.requests.push({ path: path + url.search, method, body });
    const json = (data: unknown, status = 200) => Response.json(data, { status });
    if (path === '/auth/me') {
      if (state.failStartup) throw new TypeError('offline');
      return json(state.session);
    }
    if (path === '/auth/signup' || path === '/auth/login') return json(state.session);
    if (path === '/auth/logout') return new Response(null, { status: 204 });
    if (path === '/tickets/assignees')
      return json({ assignees: state.members.filter((m) => m.role !== 'viewer') });
    if (path === '/tickets/stats')
      return json({
        total: state.total,
        open: state.total,
        in_progress: 0,
        resolved: 0,
        closed: 0,
        overdue: state.recent.notifications.length,
        mine: 0,
        responseTargetSeconds: 60,
      });
    if (path === '/events/recent') return json(state.recent);
    if (path === '/members' && method === 'GET') return json({ members: state.members });
    if (path === '/members' && method === 'POST')
      return json({ member: { ...agent, ...body } }, 201);
    if (/^\/members\/[^/]+\/role$/.test(path))
      return json({ member: { ...agent, role: body.role } });
    if (/^\/members\/[^/]+\/password$/.test(path) && method === 'PATCH')
      return new Response(null, { status: 204 });
    if (path.startsWith('/members/') && method === 'DELETE')
      return new Response(null, { status: 204 });
    if (path === '/tickets' && method === 'POST')
      return json({ ticket: { ...sample, ...body } }, 201);
    if (path === '/tickets') {
      const page = Number(url.searchParams.get('page') ?? 1);
      const limit = Number(url.searchParams.get('limit') ?? 8);
      return json({
        tickets: state.tickets,
        pagination: { page, limit, total: state.total, totalPages: Math.ceil(state.total / limit) },
      });
    }
    if (path.endsWith('/comments')) {
      if (method === 'POST') {
        const comment: Comment = {
          id: 'comment-1',
          ticketId: sample.id,
          orgId: user.orgId,
          authorId: user.id,
          authorName: user.name,
          authorRole: 'agent',
          body: String(body.body),
          createdAt: new Date().toISOString(),
        };
        state.comments.push(comment);
        return json({ comment }, 201);
      }
      return json({
        comments: state.comments,
        pagination: {
          page: 1,
          limit: 20,
          total: state.comments.length,
          totalPages: Math.ceil(state.comments.length / 20),
        },
      });
    }
    if (path === `/tickets/${sample.id}`) {
      if (user.role === 'agent' && state.tickets[0]?.assigneeId !== user.id)
        return json({ error: { code: 'TICKET_NOT_FOUND', message: 'Ticket not found.' } }, 404);
      if (method === 'PATCH') {
        if (state.stale)
          return json(
            {
              error: {
                code: 'TICKET_CHANGED',
                message: 'This ticket changed while you were editing.',
              },
            },
            409,
          );
        state.tickets[0] = {
          ...state.tickets[0],
          ...body,
          updatedAt: '2026-12-02T08:01:00.000Z',
        } as Ticket;
      }
      return json({ ticket: state.tickets[0] });
    }
    throw new Error(`Unexpected fixture request: ${method} ${path}`);
  };
  return state;
}
