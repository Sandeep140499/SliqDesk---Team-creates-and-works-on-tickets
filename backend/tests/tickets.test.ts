import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/fixture.js';

describe('tickets and comments', () => {
  let f: Awaited<ReturnType<typeof fixture>> | undefined;
  beforeEach(async () => {
    f = undefined;
    f = await fixture('tickets');
  });
  afterEach(async () => {
    await f?.close();
  });

  it('allows Admin/Viewer creation, blocks Agent creation and keeps Viewer updates read-only', async () => {
    const t = f!;
    const agent = await t.member('agent');
    const viewer = await t.member('viewer');
    const ticket = await t.create({ priority: 'high' });
    assert.equal(ticket.status, 'open');
    assert.equal(ticket.orgId, t.owner.orgId);
    assert.equal((await t.create({}, viewer.cookie)).createdById, viewer.user.id);
    assert.equal(
      (
        await t.request('/tickets', {
          method: 'POST',
          cookie: agent.cookie,
          body: { title: 'Blocked Agent request', description: 'No creation permission' },
        })
      ).status,
      403,
    );
    for (const [path, method, body] of [
      [`/tickets/${ticket.id}`, 'PATCH', { priority: 'urgent' }],
      [`/tickets/${ticket.id}/comments`, 'POST', { body: 'Blocked' }],
    ] as const)
      assert.equal((await t.request(path, { method, body, cookie: viewer.cookie })).status, 403);
    assert.equal((await t.request(`/tickets/${ticket.id}`, { cookie: viewer.cookie })).status, 200);
    assert.equal(
      (await t.request(`/tickets/${ticket.id}/comments`, { cookie: viewer.cookie })).status,
      200,
    );
  });
  it('isolates ticket details, updates, comments, and assignees by tenant', async () => {
    const t = f!;
    const other = await t.signup('other@example.test');
    const ticket = await t.create({}, other.cookie);
    for (const [path, method, body] of [
      [`/tickets/${ticket.id}`, 'GET', undefined],
      [`/tickets/${ticket.id}`, 'PATCH', { priority: 'urgent' }],
      [`/tickets/${ticket.id}/comments`, 'GET', undefined],
      [`/tickets/${ticket.id}/comments`, 'POST', { body: 'Blocked' }],
    ] as const)
      assert.equal((await t.request(path, { method, body })).status, 404);
    assert.equal((await (await t.request('/tickets')).json()).tickets.length, 0);
    assert.equal(
      (
        await t.request('/tickets', {
          method: 'POST',
          body: {
            title: 'Invalid assignment',
            description: 'Foreign member',
            assigneeId: other.user.id,
          },
        })
      ).status,
      400,
    );
  });
  it('limits Agents to assigned tickets and leaves assignment to Admins', async () => {
    const t = f!;
    const first = await t.member('agent', 'first@example.test');
    const second = await t.member('agent', 'second@example.test');
    const assigned = await t.create({ assigneeId: second.user.id });
    const unassigned = await t.create();
    for (const ticket of [assigned, unassigned]) {
      assert.equal(
        (await t.request(`/tickets/${ticket.id}`, { cookie: first.cookie })).status,
        404,
      );
      assert.equal(
        (
          await t.request(`/tickets/${ticket.id}`, {
            method: 'PATCH',
            cookie: first.cookie,
            body: { priority: 'urgent' },
          })
        ).status,
        404,
      );
    }
    const own = await t.create({ assigneeId: first.user.id });
    assert.equal(
      (
        await t.request(`/tickets/${own.id}`, {
          method: 'PATCH',
          cookie: first.cookie,
          body: { priority: 'high', status: 'in_progress' },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await t.request(`/tickets/${own.id}`, {
          method: 'PATCH',
          cookie: first.cookie,
          body: { assigneeId: second.user.id },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await t.request(`/tickets/${own.id}`, {
          method: 'PATCH',
          body: { assigneeId: second.user.id },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await t.request(`/tickets/${own.id}`, {
          method: 'PATCH',
          cookie: first.cookie,
          body: { priority: 'low' },
        })
      ).status,
      404,
    );
  });
  it('enforces status transitions and closed-ticket immutability', async () => {
    const t = f!;
    const ticket = await t.create();
    const status = (value: string) =>
      t.request(`/tickets/${ticket.id}`, { method: 'PATCH', body: { status: value } });
    assert.equal((await status('closed')).status, 409);
    assert.equal((await status('in_progress')).status, 200);
    assert.equal((await status('resolved')).status, 200);
    assert.equal((await status('in_progress')).status, 409);
    assert.equal((await status('open')).status, 200);
    assert.equal((await status('resolved')).status, 200);
    assert.equal((await status('closed')).status, 200);
    assert.equal(
      (
        await t.request(`/tickets/${ticket.id}`, {
          method: 'PATCH',
          body: { title: 'Cannot change closed ticket' },
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await t.request(`/tickets/${ticket.id}/comments`, {
          method: 'POST',
          body: { body: 'Blocked' },
        })
      ).status,
      409,
    );
  });
  it('records the first response once and keeps the comment author’s historical role', async () => {
    const t = f!;
    const agent = await t.member('agent');
    const ticket = await t.create({ priority: 'high', assigneeId: agent.user.id });
    const first = await t.comment(ticket.id, 'Investigating now.', agent.cookie);
    await t.comment(ticket.id, 'Additional information.');
    assert.equal(
      (await (await t.request(`/tickets/${ticket.id}`)).json()).ticket.firstResponseAt,
      first.createdAt,
    );
    assert.equal(
      (
        await t.request(`/members/${agent.user.id}/role`, {
          method: 'PATCH',
          body: { role: 'viewer' },
        })
      ).status,
      200,
    );
    const data = await (await t.request(`/tickets/${ticket.id}/comments?page=1&limit=1`)).json();
    assert.equal(data.comments[0].authorRole, 'agent');
    assert.equal(data.pagination.total, 2);
    assert.equal(
      (
        await t.request(`/tickets/${ticket.id}/comments`, {
          method: 'POST',
          cookie: agent.cookie,
          body: { body: 'No longer permitted.' },
        })
      ).status,
      403,
    );
  });
  it('filters and paginates by priority, status, and assignee', async () => {
    const t = f!;
    const agent = await t.member('agent');
    const assigned = await t.create({ priority: 'high', assigneeId: agent.user.id });
    await t.create({ priority: 'high' });
    await t.create({ priority: 'high' });
    await t.create({ priority: 'low' });
    const first = await (
      await t.request('/tickets?priority=high&assignee=unassigned&page=1&limit=1')
    ).json();
    const second = await (
      await t.request('/tickets?priority=high&assignee=unassigned&page=2&limit=1')
    ).json();
    assert.equal(first.pagination.total, 2);
    assert.equal(first.pagination.totalPages, 2);
    assert.notEqual(first.tickets[0].id, second.tickets[0].id);
    const page = await (await t.request(`/tickets?assignee=${agent.user.id}&status=open`)).json();
    assert.equal(page.pagination.total, 1);
    assert.equal(page.tickets[0].id, assigned.id);
    assert.equal((await t.request('/tickets?limit=101')).status, 400);
    assert.equal((await t.request('/tickets?page=0')).status, 400);
  });
  it('rejects Viewer assignees, organization injection, and empty patches', async () => {
    const t = f!;
    const viewer = await t.member('viewer');
    assert.equal(
      (
        await t.request('/tickets', {
          method: 'POST',
          body: {
            title: 'Invalid assignee',
            description: 'Viewer cannot work tickets.',
            assigneeId: viewer.user.id,
          },
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await t.request('/tickets', {
          method: 'POST',
          body: {
            title: 'Injected tenant',
            description: 'Must come from session.',
            orgId: t.owner.orgId,
          },
        })
      ).status,
      400,
    );
    const ticket = await t.create();
    assert.equal(
      (await t.request(`/tickets/${ticket.id}`, { method: 'PATCH', body: {} })).status,
      400,
    );
    const options = await (await t.request('/tickets/assignees', { cookie: viewer.cookie })).json();
    assert.ok(options.assignees.every((item: { role: string }) => item.role !== 'viewer'));
  });
});
