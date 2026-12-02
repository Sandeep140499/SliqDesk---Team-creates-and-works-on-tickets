import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/fixture.js';

describe('client dashboard APIs', () => {
  let f: Awaited<ReturnType<typeof fixture>> | undefined;
  beforeEach(async () => {
    f = undefined;
    f = await fixture('client_api');
  });
  afterEach(async () => {
    await f?.close();
  });

  it('scopes dashboard totals and assignee/author metadata to the workspace', async () => {
    const t = f!;
    const agent = await t.member('agent');
    const own = await t.create({ assigneeId: agent.user.id });
    await t.comment(own.id);
    const other = await t.signup('other@example.test');
    await t.create({}, other.cookie);
    const stats = await (await t.request('/tickets/stats')).json();
    assert.equal(stats.total, 1);
    assert.equal(stats.open, 1);
    assert.ok(stats.responseTargetSeconds > 0);
    const ticket = (await (await t.request(`/tickets/${own.id}`)).json()).ticket;
    assert.equal(ticket.creatorName, t.owner.name);
    assert.equal(ticket.assigneeName, agent.user.name);
    assert.equal(ticket.commentCount, 1);
    assert.equal(
      (await (await t.request('/tickets/stats', { cookie: other.cookie })).json()).total,
      1,
    );
  });

  it('filters search/overdue within the tenant and treats query text as data', async () => {
    const t = f!;
    const flagged = await t.create({ title: 'Checkout issue', priority: 'high' });
    await t.create({ title: 'Checkout explanation', priority: 'low' });
    await t.store.run(
      'UPDATE tickets SET overdue = TRUE, overdue_at = clock_timestamp() WHERE id = $1',
      flagged.id,
    );
    const page = await (await t.request('/tickets?search=checkout&overdue=true')).json();
    assert.equal(page.pagination.total, 1);
    assert.equal(page.tickets[0].id, flagged.id);
    assert.equal(
      (await (await t.request('/tickets?search=checkout&overdue=false')).json()).pagination.total,
      1,
    );
    const query = new URLSearchParams({ search: "' OR 1=1 --" });
    assert.equal((await (await t.request(`/tickets?${query}`)).json()).pagination.total, 0);
  });

  it('rejects stale client edits without changing the ticket', async () => {
    const t = f!;
    const ticket = await t.create();
    const response = await t.request(`/tickets/${ticket.id}`, {
      method: 'PATCH',
      body: { priority: 'high', expectedUpdatedAt: ticket.updatedAt },
    });
    assert.equal(response.status, 200);
    const updated = (await response.json()).ticket;
    await t.store.run(
      "UPDATE tickets SET updated_at = updated_at + INTERVAL '1 second' WHERE id = $1",
      ticket.id,
    );
    const stale = await t.request(`/tickets/${ticket.id}`, {
      method: 'PATCH',
      body: { priority: 'urgent', expectedUpdatedAt: updated.updatedAt },
    });
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).error.code, 'TICKET_CHANGED');
    assert.equal((await (await t.request(`/tickets/${ticket.id}`)).json()).ticket.priority, 'high');
    assert.equal(
      (
        await t.request(`/tickets/${ticket.id}`, {
          method: 'PATCH',
          body: { expectedUpdatedAt: updated.updatedAt },
        })
      ).status,
      400,
    );
  });

  it('returns persisted alerts and an organization-scoped live cursor', async () => {
    const t = f!;
    const own = await t.create({ priority: 'high' });
    await t.store.run(
      'UPDATE tickets SET overdue = TRUE, overdue_at = clock_timestamp() WHERE id = $1',
      own.id,
    );
    const other = await t.signup('other@example.test');
    const foreign = await t.create({ priority: 'high' }, other.cookie);
    await t.store.run(
      'UPDATE tickets SET overdue = TRUE, overdue_at = clock_timestamp() WHERE id = $1',
      foreign.id,
    );
    const recent = await (await t.request('/events/recent')).json();
    assert.ok(recent.events.every((event: { orgId: string }) => event.orgId === t.owner.orgId));
    assert.equal(recent.notifications.length, 1);
    assert.equal(recent.notifications[0].ticketId, own.id);
    assert.equal(recent.notifications[0].title, own.title);
    const expected = await t.store.get<{ cursor: string }>(
      'SELECT COALESCE(MAX(id), 0)::text AS cursor FROM events WHERE org_id = $1',
      t.owner.orgId,
    );
    assert.equal(recent.cursor, expected!.cursor);
    assert.equal((await t.request('/events/recent', { cookie: '' })).status, 401);
  });
});
