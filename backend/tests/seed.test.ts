import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemoData, demoOrganizations, demoPassword } from '../src/seed-data.js';
import { verifyPassword } from '../src/password.js';
import { fixture } from './helpers/fixture.js';

describe('idempotent demo setup', () => {
  let f: Awaited<ReturnType<typeof fixture>> | undefined;
  beforeEach(async () => {
    f = undefined;
    f = await fixture('seed');
  });
  afterEach(async () => {
    await f?.close();
  });

  it('creates two organizations with each role, tickets, and valid independent password hashes', async () => {
    const t = f!;
    const result = await seedDemoData(t.store);
    assert.deepEqual(
      result.map((row) => row.status),
      ['created', 'created'],
    );
    for (const org of demoOrganizations) {
      const users = await t.store.all<{ role: string; password_hash: string }>(
        'SELECT role, password_hash FROM users WHERE org_id = $1 ORDER BY role',
        org.id,
      );
      assert.deepEqual(
        users.map((user) => user.role),
        ['admin', 'agent', 'viewer'],
      );
      assert.equal(new Set(users.map((user) => user.password_hash)).size, 3);
      for (const user of users)
        assert.equal(await verifyPassword(demoPassword, user.password_hash), true);
      assert.equal(
        (await t.store.get<{ count: number }>(
          'SELECT COUNT(*)::int AS count FROM tickets WHERE org_id = $1',
          org.id,
        ))!.count,
        6,
      );
    }
    assert.equal((await t.request('/auth/me')).status, 200);
  });

  it('keeps edits and existing records when setup is repeated', async () => {
    const t = f!;
    await seedDemoData(t.store);
    await t.store.run("UPDATE users SET name = 'Updated Name' WHERE email = 'agent@acme.test'");
    const before = await t.store.get<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM tickets',
    );
    assert.deepEqual(
      (await seedDemoData(t.store)).map((row) => row.status),
      ['existing', 'existing'],
    );
    assert.equal(
      (await t.store.get<{ name: string }>(
        "SELECT name FROM users WHERE email = 'agent@acme.test'",
      ))!.name,
      'Updated Name',
    );
    assert.equal(
      (await t.store.get<{ count: number }>('SELECT COUNT(*)::int AS count FROM tickets'))!.count,
      before!.count,
    );
  });

  it('retains an existing account if a reserved demo email is already used', async () => {
    const t = f!;
    const existing = await t.member('agent');
    // Simulate an older record before domain-based member creation.
    await t.store.run("UPDATE users SET email='admin@acme.test' WHERE id=$1", existing.user.id);
    const result = await seedDemoData(t.store);
    assert.equal(result[0].status, 'skipped');
    assert.equal(result[1].status, 'created');
    assert.equal(
      (await t.store.get<{ org_id: string }>(
        'SELECT org_id FROM users WHERE id = $1',
        existing.user.id,
      ))!.org_id,
      t.owner.orgId,
    );
  });

  it('serializes concurrent setup without duplicating demo records', async () => {
    const t = f!;
    await Promise.all([seedDemoData(t.store), seedDemoData(t.store)]);
    assert.equal(
      (await t.store.get<{ count: number }>('SELECT COUNT(*)::int AS count FROM seed_history'))!
        .count,
      2,
    );
    assert.equal(
      (await t.store.get<{ count: number }>('SELECT COUNT(*)::int AS count FROM tickets'))!.count,
      12,
    );
  });
});
