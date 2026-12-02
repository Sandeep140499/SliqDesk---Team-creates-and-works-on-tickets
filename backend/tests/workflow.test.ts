import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/fixture.js';
import { runSlaSweep } from '../src/sla.js';

describe('resolved status ownership and overdue inbox', () => {
  let f: Awaited<ReturnType<typeof fixture>> | undefined;
  beforeEach(async () => {
    f = await fixture('workflow');
  });
  afterEach(async () => {
    await f?.close();
  });

  it('lets an assignee resolve, then permits only Admin to reopen or close', async () => {
    const t = f!;
    const agent = await t.member('agent');
    const viewer = await t.member('viewer');
    const ticket = await t.create({ assigneeId: agent.user.id });
    const patch = (body: Record<string, unknown>, cookie = agent.cookie) =>
      t.request(`/tickets/${ticket.id}`, { method: 'PATCH', cookie, body });
    assert.equal((await patch({ status: 'resolved' })).status, 200);
    for (const status of ['open', 'closed']) {
      const denied = await patch({ status });
      assert.equal(denied.status, 403);
      assert.equal((await denied.json()).error.code, 'RESOLVED_STATUS_FORBIDDEN');
    }
    assert.equal((await patch({ status: 'open' }, viewer.cookie)).status, 403);
    assert.equal((await patch({ status: 'resolved', priority: 'low' })).status, 200);
    assert.equal((await patch({ status: 'open' }, t.ownerCookie)).status, 200);
    assert.equal((await patch({ status: 'in_progress' })).status, 200);
    assert.equal((await patch({ status: 'resolved' })).status, 200);
    assert.equal((await patch({ status: 'closed' }, t.ownerCookie)).status, 200);
    assert.equal((await patch({ status: 'open' }, t.ownerCookie)).status, 409);
  });

  it('places older overdue tickets before newer normal tickets across pages and roles', async () => {
    const t = f!;
    const agent = await t.member('agent');
    const viewer = await t.member('viewer');
    const due = await t.create({
      title: 'Checkout overdue',
      priority: 'high',
      assigneeId: agent.user.id,
    });
    await t.store.run(
      "UPDATE tickets SET created_at = clock_timestamp() - INTERVAL '2 minutes' WHERE id=$1",
      due.id,
    );
    const normal = await t.create({
      title: 'Checkout recent',
      priority: 'low',
      assigneeId: agent.user.id,
    });
    const foreign = await t.signup('foreign@workflow.test');
    const other = await t.create({ title: 'Checkout foreign', priority: 'urgent' }, foreign.cookie);
    await t.store.run(
      "UPDATE tickets SET created_at = clock_timestamp() - INTERVAL '3 minutes' WHERE id=$1",
      other.id,
    );
    assert.equal(await runSlaSweep(t.store, 60), 2);
    for (const cookie of [t.ownerCookie, agent.cookie, viewer.cookie]) {
      const first = await (await t.request('/tickets?page=1&limit=1', { cookie })).json();
      const second = await (await t.request('/tickets?page=2&limit=1', { cookie })).json();
      assert.equal(first.tickets[0].id, due.id);
      assert.equal(first.tickets[0].overdue, true);
      assert.equal(second.tickets[0].id, normal.id);
      assert.equal(first.pagination.total, 2);
    }
    const mine = await (
      await t.request(`/tickets?assignee=${agent.user.id}&limit=1`, { cookie: agent.cookie })
    ).json();
    assert.equal(mine.tickets[0].id, due.id);
    const low = await (
      await t.request('/tickets?priority=low&search=checkout', { cookie: viewer.cookie })
    ).json();
    assert.equal(low.tickets.length, 1);
    assert.equal(low.tickets[0].id, normal.id);
    const otherList = await (await t.request('/tickets', { cookie: foreign.cookie })).json();
    assert.deepEqual(
      otherList.tickets.map((row: { id: string }) => row.id),
      [other.id],
    );
  });
});
