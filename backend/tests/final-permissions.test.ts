import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fixture, password } from './helpers/fixture.js';
import { runSlaSweep } from '../src/sla.js';

describe('company domain and final role permissions', () => {
  let f: Awaited<ReturnType<typeof fixture>> | undefined;
  beforeEach(async () => {
    f = await fixture('final_permissions');
  });
  afterEach(async () => {
    await f?.close();
  });
  it('derives new member emails on the server and allows first login with the initial password', async () => {
    const t = f!;
    const owner = await t.signup('admin@Business.co.in', 'Business Workspace');
    assert.equal(owner.organization.emailDomain, 'business.co.in');
    for (const role of ['agent', 'viewer'] as const) {
      const result = await t.request('/members', {
        method: 'POST',
        cookie: owner.cookie,
        body: { name: `New ${role}`, username: `New.${role}`, password, role },
      });
      assert.equal(result.status, 201, await result.clone().text());
      const { member } = await result.json();
      assert.equal(member.email, `new.${role}@business.co.in`);
      assert.equal(member.orgId, owner.organization.id);
      const cookie = await t.login(member.email);
      const me = await (await t.request('/auth/me', { cookie })).json();
      assert.equal(me.user.id, member.id);
      assert.equal(me.user.role, role);
      assert.equal(me.organization.emailDomain, 'business.co.in');
      const row = await t.store.get<{ hash: string }>(
        'SELECT password_hash AS hash FROM users WHERE id=$1',
        member.id,
      );
      assert.match(row!.hash, /^scrypt-v1:/);
      assert.notEqual(row!.hash, password);
    }
    for (const credentials of [
      { username: 'evil@foreign.test' },
      { username: 'a', email: 'a@business.co.in' },
      { email: 'outside@foreign.test' },
      { username: 'ok', orgId: t.owner.orgId },
      { username: 'a..b' },
      {},
    ]) {
      assert.equal(
        (
          await t.request('/members', {
            method: 'POST',
            cookie: owner.cookie,
            body: { name: 'Bad member', password, role: 'agent', ...credentials },
          })
        ).status,
        400,
      );
    }
    const duplicate = await t.request('/members', {
      method: 'POST',
      cookie: owner.cookie,
      body: { name: 'Duplicate', username: 'NEW.AGENT', password, role: 'agent' },
    });
    assert.equal(duplicate.status, 409);
  });
  it('backfills an existing company once without changing IDs, names, passwords or existing member addresses', async () => {
    const t = f!;
    const member = await t.member('agent');
    const before = await t.store.get<{ hash: string }>(
      'SELECT password_hash AS hash FROM users WHERE id=$1',
      member.user.id,
    );
    await t.store.run('UPDATE organizations SET email_domain=NULL WHERE id=$1', t.owner.orgId);
    await t.restart();
    let me = await (await t.request('/auth/me')).json();
    assert.equal(me.organization.emailDomain, 'example.test');
    assert.equal(me.organization.name, 'Test Workspace');
    assert.equal(me.user.id, t.owner.id);
    await t.store.run("UPDATE users SET email='owner@changed.test' WHERE id=$1", t.owner.id);
    await t.restart();
    me = await (await t.request('/auth/me')).json();
    assert.equal(me.organization.emailDomain, 'example.test');
    const after = await t.store.get<{ hash: string; email: string }>(
      'SELECT password_hash AS hash,email FROM users WHERE id=$1',
      member.user.id,
    );
    assert.equal(after!.hash, before!.hash);
    assert.equal(after!.email, member.user.email);
    assert.ok(await t.login(member.user.email));
  });
  it('scopes every Agent read and write while Viewers can create unassigned requests and track all company tickets', async () => {
    const t = f!;
    const a = await t.member('agent');
    const b = await t.member('agent', 'other@example.test');
    const v = await t.member('viewer');
    const mine = await t.create({
      title: 'Assigned payment investigation',
      assigneeId: a.user.id,
      priority: 'urgent',
    });
    const other = await t.create({ title: 'Other private assignment', assigneeId: b.user.id });
    const unassigned = await t.create({ title: 'Unassigned for admin triage' });
    const viewerTicket = await t.create({ title: 'Viewer payment request' }, v.cookie);
    assert.equal(viewerTicket.assigneeId, null);
    assert.equal(viewerTicket.createdById, v.user.id);
    assert.equal(
      (
        await t.request('/tickets', {
          method: 'POST',
          cookie: a.cookie,
          body: { title: 'Forbidden create', description: 'Agent' },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await t.request('/tickets', {
          method: 'POST',
          cookie: v.cookie,
          body: { title: 'Cannot self assign', description: 'Viewer', assigneeId: a.user.id },
        })
      ).status,
      403,
    );
    for (const ticket of [other, unassigned, viewerTicket])
      for (const [path, method, body] of [
        [`/tickets/${ticket.id}`, 'GET', undefined],
        [`/tickets/${ticket.id}/comments`, 'GET', undefined],
        [`/tickets/${ticket.id}`, 'PATCH', { status: 'resolved' }],
        [`/tickets/${ticket.id}/comments`, 'POST', { body: 'Unauthorized reply' }],
      ] as const)
        assert.equal((await t.request(path, { method, body, cookie: a.cookie })).status, 404);
    for (const query of ['', `?assignee=${b.user.id}`, '?assignee=unassigned', '?search=Other']) {
      const list = await (await t.request('/tickets' + query, { cookie: a.cookie })).json();
      assert.ok(list.tickets.every((row: { id: string }) => row.id === mine.id));
    }
    const stats = await (await t.request('/tickets/stats', { cookie: a.cookie })).json();
    assert.equal(stats.total, 1);
    assert.equal(stats.mine, 1);
    assert.equal(stats.open, 1);
    const options = await (await t.request('/tickets/assignees', { cookie: a.cookie })).json();
    assert.deepEqual(
      options.assignees.map((row: { id: string }) => row.id),
      [a.user.id],
    );
    const all = await (await t.request('/tickets', { cookie: v.cookie })).json();
    assert.equal(all.pagination.total, 4);
    await t.comment(mine.id, 'Agent investigating the customer payment.', a.cookie);
    assert.equal(
      (
        await t.request(`/tickets/${mine.id}`, {
          method: 'PATCH',
          cookie: a.cookie,
          body: { assigneeId: b.user.id },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await t.request(`/tickets/${mine.id}`, {
          method: 'PATCH',
          cookie: a.cookie,
          body: { status: 'resolved' },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await t.request(`/tickets/${mine.id}`, {
          method: 'PATCH',
          cookie: a.cookie,
          body: { status: 'closed' },
        })
      ).status,
      403,
    );
    assert.equal(
      (await t.request(`/tickets/${mine.id}`, { method: 'PATCH', body: { status: 'closed' } }))
        .status,
      200,
    );
  });
  it('filters history, alerts and SSE and sends only a generic invalidation after reassignment', async () => {
    const t = f!;
    const a = await t.member('agent');
    const b = await t.member('agent', 'second@example.test');
    const mine = await t.create({
      title: 'My overdue payment ticket',
      assigneeId: a.user.id,
      priority: 'urgent',
    });
    const hidden = await t.create({
      title: 'Hidden checkout details',
      assigneeId: b.user.id,
      priority: 'urgent',
    });
    await t.store.run(
      "UPDATE tickets SET created_at=clock_timestamp()-INTERVAL '2 minutes' WHERE org_id=$1",
      t.owner.orgId,
    );
    await runSlaSweep(t.store, 60);
    let recent = await (await t.request('/events/recent', { cookie: a.cookie })).json();
    assert.deepEqual(
      recent.notifications.map((row: { ticketId: string }) => row.ticketId),
      [mine.id],
    );
    for (const path of ['/events', '/events/recent']) {
      const serialized = JSON.stringify(await (await t.request(path, { cookie: a.cookie })).json());
      assert.ok(!serialized.includes(hidden.id));
      assert.ok(!serialized.includes(hidden.title));
    }
    const stream = await t.stream(a.cookie, recent.cursor);
    await stream.next('ready');
    assert.equal(
      (await t.request(`/tickets/${mine.id}`, { method: 'PATCH', body: { assigneeId: b.user.id } }))
        .status,
      200,
    );
    const invalidated = await stream.next('ticket.access_changed');
    assert.deepEqual(invalidated.payload, {});
    assert.equal(invalidated.ticketTitle, null);
    assert.ok(!JSON.stringify(invalidated).includes(mine.id));
    recent = await (await t.request('/events/recent', { cookie: a.cookie })).json();
    assert.equal(recent.notifications.length, 0);
    assert.equal((await t.request(`/tickets/${mine.id}`, { cookie: a.cookie })).status, 404);
    await t.create({ title: 'Hidden unassigned update' });
    const newlyAssigned = await t.create({ title: 'New work for Agent', assigneeId: a.user.id });
    assert.equal((await stream.next('ticket.created')).payload.ticketId, newlyAssigned.id);
    await stream.close();
  });
  it('narrows an already-open Viewer stream when the user becomes an Agent', async () => {
    const t = f!;
    const v = await t.member('viewer');
    const recent = await (await t.request('/events/recent', { cookie: v.cookie })).json();
    const stream = await t.stream(v.cookie, recent.cursor);
    await stream.next('ready');
    await t.request(`/members/${v.user.id}/role`, { method: 'PATCH', body: { role: 'agent' } });
    await stream.next('members.changed');
    await t.create({ title: 'Secret after demotion' });
    const visible = await t.create({ title: 'Assigned after demotion', assigneeId: v.user.id });
    assert.equal((await stream.next('ticket.created')).payload.ticketId, visible.id);
    await stream.close();
  });
});
