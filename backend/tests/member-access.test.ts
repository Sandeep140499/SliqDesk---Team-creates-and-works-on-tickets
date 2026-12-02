import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, password } from './helpers/fixture.js';

describe('member access and assignee status rules', () => {
  let f: Awaited<ReturnType<typeof fixture>> | undefined;
  beforeEach(async () => {
    f = await fixture('member_access');
  });
  afterEach(async () => {
    await f?.close();
  });

  it('resets Agent/Viewer passwords without changing identity, revokes old sessions, and permits new logins', async () => {
    const t = f!;
    const newPassword = 'FreshDesk456!';
    for (const role of ['agent', 'viewer'] as const) {
      const member = await t.member(role);
      const stream = await t.stream(member.cookie);
      await stream.next('ready');
      const reset = await t.request(`/members/${member.user.id}/password`, {
        method: 'PATCH',
        body: { password: newPassword },
      });
      assert.equal(reset.status, 204);
      assert.equal(await reset.text(), '');
      await stream.next('session.expired');
      await stream.close();
      assert.equal((await t.request('/auth/me', { cookie: member.cookie })).status, 401);
      assert.equal(
        (
          await t.request('/auth/login', {
            method: 'POST',
            cookie: '',
            body: { email: member.user.email, password },
          })
        ).status,
        401,
      );
      const login = await t.request('/auth/login', {
        method: 'POST',
        cookie: '',
        body: { email: member.user.email, password: newPassword },
      });
      assert.equal(login.status, 200);
      const identity = await login.json();
      assert.equal(identity.user.id, member.user.id);
      assert.equal(identity.user.role, role);
      assert.equal(identity.user.orgId, t.owner.orgId);
      assert.ok(!JSON.stringify(identity).includes('password'));
      const cookie = login.headers.get('set-cookie')!.split(';')[0];
      assert.match(login.headers.get('set-cookie')!, /HttpOnly/);
      assert.equal((await t.request('/auth/me', { cookie })).status, 200);
      const row = await t.store.get<{ hash: string }>(
        'SELECT password_hash AS hash FROM users WHERE id=$1',
        member.user.id,
      );
      assert.match(row!.hash, /^scrypt-v1:[a-f0-9]{32}:[a-f0-9]{128}$/);
      assert.notEqual(row!.hash, newPassword);
    }
  });

  it('restricts password reset to Admins in the same organization', async () => {
    const t = f!;
    const agent = await t.member('agent');
    const viewer = await t.member('viewer');
    const other = await t.signup('foreign@example.test');
    for (const cookie of ['', agent.cookie, viewer.cookie]) {
      assert.equal(
        (
          await t.request(`/members/${agent.user.id}/password`, {
            method: 'PATCH',
            cookie,
            body: { password: 'FreshDesk456!' },
          })
        ).status,
        cookie ? 403 : 401,
      );
    }
    assert.equal(
      (
        await t.request(`/members/${agent.user.id}/password`, {
          method: 'PATCH',
          cookie: other.cookie,
          body: { password: 'FreshDesk456!' },
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await t.request(`/members/${other.user.id}/password`, {
          method: 'PATCH',
          body: { password: 'FreshDesk456!' },
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await t.request(`/members/${t.owner.id}/password`, {
          method: 'PATCH',
          body: { password: 'FreshDesk456!' },
        })
      ).status,
      409,
    );
    assert.ok(await t.login(agent.user.email));
    assert.equal((await t.request('/auth/me', { cookie: other.cookie })).status, 200);
  });

  it('rejects invalid reset bodies and removed members without revoking valid sessions', async () => {
    const t = f!;
    const member = await t.member('agent');
    const path = `/members/${member.user.id}/password`;
    for (const body of [{}, { password: 'short' }, { password, role: 'admin' }])
      assert.equal((await t.request(path, { method: 'PATCH', body })).status, 400);
    assert.equal(
      (
        await t.request(path, {
          method: 'PATCH',
          body: { password },
          headers: { 'X-Sliq-Request': '' },
        })
      ).status,
      403,
    );
    assert.equal((await t.request('/auth/me', { cookie: member.cookie })).status, 200);
    assert.equal((await t.request(`/members/${member.user.id}`, { method: 'DELETE' })).status, 204);
    assert.equal((await t.request(path, { method: 'PATCH', body: { password } })).status, 404);
  });

  it('allows only Admin/current assignee status changes and rejects claiming plus status in one request', async () => {
    const t = f!;
    const agent = await t.member('agent');
    const another = await t.member('agent', 'another@example.test');
    const viewer = await t.member('viewer');
    const ticket = await t.create();
    for (const body of [
      { status: 'in_progress' },
      { assigneeId: agent.user.id, status: 'in_progress' },
    ]) {
      const denied = await t.request(`/tickets/${ticket.id}`, {
        method: 'PATCH',
        cookie: agent.cookie,
        body,
      });
      assert.equal(denied.status, 403);
      assert.equal((await denied.json()).error.code, 'STATUS_FORBIDDEN');
    }
    let current = (await (await t.request(`/tickets/${ticket.id}`)).json()).ticket;
    assert.equal(current.status, 'open');
    assert.equal(current.assigneeId, null);
    assert.equal(
      (
        await t.request(`/tickets/${ticket.id}`, {
          method: 'PATCH',
          cookie: agent.cookie,
          body: { status: 'open', priority: 'high', assigneeId: agent.user.id },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await t.request(`/tickets/${ticket.id}`, {
          method: 'PATCH',
          cookie: agent.cookie,
          body: { status: 'in_progress' },
        })
      ).status,
      200,
    );
    for (const cookie of [another.cookie, viewer.cookie])
      assert.equal(
        (
          await t.request(`/tickets/${ticket.id}`, {
            method: 'PATCH',
            cookie,
            body: { status: 'resolved' },
          })
        ).status,
        403,
      );
    assert.equal(
      (await t.request(`/tickets/${ticket.id}`, { method: 'PATCH', body: { status: 'resolved' } }))
        .status,
      200,
    );
    current = (await (await t.request(`/tickets/${ticket.id}`)).json()).ticket;
    assert.equal(current.status, 'resolved');
    const unassigned = await t.create();
    assert.equal(
      (
        await t.request(`/tickets/${unassigned.id}`, {
          method: 'PATCH',
          body: { status: 'in_progress' },
        })
      ).status,
      200,
    );
  });
});
