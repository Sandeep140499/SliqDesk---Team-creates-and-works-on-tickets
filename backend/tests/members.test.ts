import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, password } from './helpers/fixture.js';

describe('organization members', () => {
  let f: Awaited<ReturnType<typeof fixture>> | undefined;
  beforeEach(async () => {
    f = undefined;
    f = await fixture('members');
  });
  afterEach(async () => {
    await f?.close();
  });

  it('requires a session and rejects Agent/Viewer membership writes', async () => {
    const t = f!;
    assert.equal((await t.request('/members', { cookie: '' })).status, 401);
    for (const role of ['agent', 'viewer'] as const) {
      const member = await t.member(role);
      for (const options of [
        { path: '/members', method: 'GET' },
        {
          path: '/members',
          method: 'POST',
          body: { name: 'Blocked', email: 'blocked@example.test', password, role: 'viewer' },
        },
        { path: `/members/${t.owner.id}/role`, method: 'PATCH', body: { role: 'viewer' } },
        { path: `/members/${t.owner.id}`, method: 'DELETE' },
      ])
        assert.equal(
          (await t.request(options.path, { ...options, cookie: member.cookie })).status,
          403,
        );
    }
  });
  it('creates each role with working credentials and safe public fields', async () => {
    const t = f!;
    for (const role of ['admin', 'agent', 'viewer'] as const) {
      const member = await t.member(role);
      assert.equal(member.user.role, role);
      assert.equal(member.user.orgId, t.owner.orgId);
    }
    const response = await t.request('/members');
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.members.length, 4);
    assert.ok(!JSON.stringify(data).includes('password'));
  });
  it('rejects duplicate email and client-supplied organization identity', async () => {
    const t = f!;
    await t.member('agent');
    const duplicate = await t.request('/members', {
      method: 'POST',
      body: { name: 'Duplicate', email: 'AGENT@EXAMPLE.TEST', password, role: 'viewer' },
    });
    assert.equal(duplicate.status, 409);
    const injected = await t.request('/members', {
      method: 'POST',
      body: {
        name: 'Injected',
        email: 'new@example.test',
        password,
        role: 'viewer',
        orgId: t.owner.orgId,
      },
    });
    assert.equal(injected.status, 400);
  });
  it('isolates member lists, role changes, and removal by tenant', async () => {
    const t = f!;
    const other = await t.signup('other@example.test');
    const list = await t.request('/members');
    assert.ok(
      (await list.json()).members.every(
        (member: { orgId: string }) => member.orgId === t.owner.orgId,
      ),
    );
    assert.equal(
      (
        await t.request(`/members/${other.user.id}/role`, {
          method: 'PATCH',
          body: { role: 'viewer' },
        })
      ).status,
      404,
    );
    assert.equal((await t.request(`/members/${other.user.id}`, { method: 'DELETE' })).status, 404);
  });
  it('applies a new role to an already issued session', async () => {
    const t = f!;
    const member = await t.member('agent');
    assert.equal(
      (
        await t.request(`/members/${member.user.id}/role`, {
          method: 'PATCH',
          body: { role: 'viewer' },
        })
      ).status,
      200,
    );
    const me = await t.request('/auth/me', { cookie: member.cookie });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).user.role, 'viewer');
  });
  it('soft-removes a member, revokes sessions, and denies a new login', async () => {
    const t = f!;
    const member = await t.member('agent');
    for (const headers of [{ 'X-Sliq-Request': '' }, { 'Sec-Fetch-Site': 'cross-site' }] as Array<
      Record<string, string>
    >) {
      assert.equal(
        (await t.request(`/members/${member.user.id}`, { method: 'DELETE', headers })).status,
        403,
      );
    }
    assert.equal(
      (
        await t.request(`/members/${member.user.id}`, {
          method: 'DELETE',
          body: { ignored: true },
          headers: { 'Content-Type': 'text/plain' },
        })
      ).status,
      403,
    );
    assert.equal((await t.request(`/members/${member.user.id}`, { method: 'DELETE' })).status, 204);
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
    assert.equal(
      (await t.store.get<{ count: number }>(
        'SELECT COUNT(*)::int AS count FROM sessions WHERE user_id=$1',
        member.user.id,
      ))!.count,
      0,
    );
  });
  it('retains the last Admin during demotion or removal', async () => {
    const t = f!;
    const demote = await t.request(`/members/${t.owner.id}/role`, {
      method: 'PATCH',
      body: { role: 'agent' },
    });
    assert.equal(demote.status, 409);
    assert.equal((await demote.json()).error.code, 'LAST_ADMIN');
    assert.equal((await t.request(`/members/${t.owner.id}`, { method: 'DELETE' })).status, 409);
  });
  it('retains one Admin during concurrent self-demotions', async () => {
    const t = f!;
    const second = await t.member('admin');
    const responses = await Promise.all([
      t.request(`/members/${t.owner.id}/role`, { method: 'PATCH', body: { role: 'agent' } }),
      t.request(`/members/${second.user.id}/role`, {
        method: 'PATCH',
        body: { role: 'agent' },
        cookie: second.cookie,
      }),
    ]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409]);
    assert.equal(
      (await t.store.get<{ count: number }>(
        "SELECT COUNT(*)::int AS count FROM users WHERE org_id=$1 AND role='admin' AND removed_at IS NULL",
        t.owner.orgId,
      ))!.count,
      1,
    );
  });
});
