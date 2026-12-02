import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readSlaSettings, runSlaSweep } from '../src/sla.js';
import { fixture } from './helpers/fixture.js';

describe('SLA configuration', () => {
  it('has usable defaults and rejects invalid timeout/poll settings', () => {
    assert.deepEqual(readSlaSettings({}), { timeoutSeconds: 60, pollIntervalMs: 5_000 });
    assert.deepEqual(readSlaSettings({ SLA_TIMEOUT_SECONDS: '30', SLA_POLL_INTERVAL_MS: '1000' }), {
      timeoutSeconds: 30,
      pollIntervalMs: 1_000,
    });
    for (const value of ['0', '-1', '1.5', 'invalid', 'Infinity']) {
      assert.throws(() => readSlaSettings({ SLA_TIMEOUT_SECONDS: value }), /SLA_TIMEOUT_SECONDS/);
    }
    assert.throws(() => readSlaSettings({ SLA_POLL_INTERVAL_MS: '0' }), /SLA_POLL_INTERVAL_MS/);
  });
});

describe('realtime events and SLA', () => {
  let f: Awaited<ReturnType<typeof fixture>> | undefined;
  beforeEach(async () => {
    f = undefined;
    f = await fixture('realtime');
  });
  afterEach(async () => {
    await f?.close();
  });

  it('isolates history and streamed events by tenant', async () => {
    const t = f!;
    const other = await t.signup('other@example.test');
    const foreign = await t.create({ priority: 'low' }, other.cookie);
    const own = await t.create({ priority: 'low' });
    const history = await t.request('/events');
    assert.equal(history.status, 200);
    const data = await history.json();
    assert.ok(data.events.length > 0);
    assert.ok(data.events.every((event: { orgId: string }) => event.orgId === t.owner.orgId));
    assert.ok(!JSON.stringify(data).includes('password'));
    const live = await t.stream();
    try {
      const event = await live.next('ticket.created');
      assert.equal(event.orgId, t.owner.orgId);
      assert.equal(event.payload.ticketId, own.id);
      assert.notEqual(event.payload.ticketId, foreign.id);
    } finally {
      await live.close();
    }
  });

  it('resumes from Last-Event-ID across an API/pool restart', async () => {
    const t = f!;
    await t.create({ priority: 'low' });
    const firstStream = await t.stream();
    let cursor: string;
    try {
      cursor = (await firstStream.next('ticket.created')).id;
    } finally {
      await firstStream.close();
    }
    await t.restart();
    const second = await t.create({ priority: 'low' });
    const resumed = await t.stream(undefined, '0', cursor!);
    try {
      const event = await resumed.next('ticket.created');
      assert.equal(event.payload.ticketId, second.id);
      assert.ok(BigInt(event.id) > BigInt(cursor!));
    } finally {
      await resumed.close();
    }
  });

  it('disconnects an already open stream after its member is removed', async () => {
    const t = f!;
    const member = await t.member('agent');
    const live = await t.stream(member.cookie);
    try {
      assert.equal(
        (await t.request(`/members/${member.user.id}`, { method: 'DELETE' })).status,
        204,
      );
      await live.untilClosed();
    } finally {
      await live.close();
    }
    assert.equal((await t.request('/events', { cookie: member.cookie })).status, 401);
  });

  it('rolls event records back with the associated business transaction', async () => {
    const t = f!;
    const id = randomUUID();
    const before = await t.store.get<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM events',
    );
    await assert.rejects(
      t.store.transaction(async (client) => {
        await client.query('SELECT id FROM organizations WHERE id = $1 FOR UPDATE', [
          t.owner.orgId,
        ]);
        await client.query(
          'INSERT INTO tickets(id, org_id, title, description, created_by) VALUES ($1, $2, $3, $4, $5)',
          [id, t.owner.orgId, 'Rolled back ticket', 'Its event must roll back too.', t.owner.id],
        );
        throw new Error('Intentional rollback');
      }),
      /Intentional rollback/,
    );
    const after = await t.store.get<{ count: number }>('SELECT COUNT(*)::int AS count FROM events');
    assert.equal(after!.count, before!.count);
    assert.equal(await t.store.get('SELECT id FROM tickets WHERE id = $1', id), undefined);
  });

  it('distinguishes timely/late replies, eligible priorities and closed tickets', async () => {
    const t = f!;
    const high = await t.create({ priority: 'high' });
    const urgent = await t.create({ priority: 'urgent' });
    const low = await t.create({ priority: 'low' });
    const timely = await t.create({ priority: 'high' });
    const late = await t.create({ priority: 'high' });
    const resolved = await t.create({ priority: 'high' });
    const closed = await t.create({ priority: 'high' });
    assert.equal(
      (
        await t.request(`/tickets/${resolved.id}`, {
          method: 'PATCH',
          body: { status: 'resolved' },
        })
      ).status,
      200,
    );
    for (const status of ['resolved', 'closed']) {
      assert.equal(
        (await t.request(`/tickets/${closed.id}`, { method: 'PATCH', body: { status } })).status,
        200,
      );
    }
    await t.store.run(
      "UPDATE tickets SET created_at = clock_timestamp() - INTERVAL '2 minutes' WHERE org_id = $1",
      t.owner.orgId,
    );
    await t.comment(timely.id);
    await t.comment(late.id);
    await t.store.run(
      `UPDATE comments c SET created_at = t.created_at + INTERVAL '500 milliseconds'
       FROM tickets t WHERE c.ticket_id = t.id AND c.org_id = t.org_id AND t.id = $1`,
      timely.id,
    );
    assert.equal(await runSlaSweep(t.store, 1), 4);
    assert.equal(await runSlaSweep(t.store, 1), 0);
    for (const [ticket, expected] of [
      [high, true],
      [urgent, true],
      [late, true],
      [resolved, true],
      [low, false],
      [timely, false],
      [closed, false],
    ] as const) {
      assert.equal(
        (await t.store.get<{ overdue: boolean }>(
          'SELECT overdue FROM tickets WHERE id = $1',
          ticket.id,
        ))!.overdue,
        expected,
      );
    }
    assert.equal(
      (await t.store.get<{ count: number }>(
        "SELECT COUNT(*)::int AS count FROM events WHERE type = 'ticket.overdue'",
      ))!.count,
      4,
    );
  });

  it('flags a pending ticket once after restart, even with concurrent sweeps', async () => {
    const t = f!;
    const ticket = await t.create({ priority: 'high' });
    await t.store.run(
      "UPDATE tickets SET created_at = clock_timestamp() - INTERVAL '2 minutes' WHERE id = $1",
      ticket.id,
    );
    await t.restart();
    const counts = await Promise.all([runSlaSweep(t.store, 1), runSlaSweep(t.store, 1)]);
    assert.equal(counts[0] + counts[1], 1);
    assert.equal(
      (await t.store.get<{ count: number }>(
        "SELECT COUNT(*)::int AS count FROM events WHERE type = 'ticket.overdue' AND payload->>'ticketId' = $1",
        ticket.id,
      ))!.count,
      1,
    );
  });

  it('requires a session and rejects invalid or overflowing event cursors', async () => {
    const t = f!;
    assert.equal((await t.request('/events', { cookie: '' })).status, 401);
    assert.equal((await t.request('/events/stream', { cookie: '' })).status, 401);
    assert.equal((await t.request('/events?after=invalid')).status, 400);
    assert.equal((await t.request('/events?after=9223372036854775808')).status, 400);
    assert.equal(
      (await t.request('/events/stream', { headers: { 'Last-Event-ID': 'invalid' } })).status,
      400,
    );
  });
});
