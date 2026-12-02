import { randomUUID } from 'node:crypto';
import type { Store } from './db.js';
import { hashPassword } from './password.js';
import { readSlaSettings } from './sla.js';

export const demoPassword = 'SliqDesk123!';
export const demoOrganizations = [
  {
    key: 'acme-v1',
    id: 'a1000000-0000-4000-8000-000000000001',
    name: 'Acme Studio',
    domain: 'acme.test',
    prefix: 'a2000000',
    names: ['Alex Morgan', 'Jamie Chen', 'Taylor Reed'],
  },
  {
    key: 'orbit-v1',
    id: 'b1000000-0000-4000-8000-000000000001',
    name: 'Orbit Labs',
    domain: 'orbit.test',
    prefix: 'b2000000',
    names: ['Sam Rivera', 'Jordan Lee', 'Casey Patel'],
  },
] as const;

export async function seedDemoData(store: Store) {
  await store.transaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [97625401]);
    await client.query(`CREATE TABLE IF NOT EXISTS seed_history (
      seed_key TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    )`);
  });
  const results: Array<{
    name: string;
    status: 'created' | 'existing' | 'skipped';
    reason?: string;
  }> = [];
  for (const org of demoOrganizations) {
    if (await store.get('SELECT seed_key FROM seed_history WHERE seed_key = $1', org.key)) {
      results.push({ name: org.name, status: 'existing' });
      continue;
    }
    const roles = ['admin', 'agent', 'viewer'] as const;
    const users: Array<{
      id: string;
      name: string;
      role: (typeof roles)[number];
      email: string;
      passwordHash: string;
    }> = [];
    for (const [index, role] of roles.entries())
      users.push({
        id: `${org.prefix}-0000-4000-8000-00000000000${index + 1}`,
        name: org.names[index],
        role,
        email: `${role}@${org.domain}`,
        passwordHash: await hashPassword(demoPassword),
      });
    const result = await store.transaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [97625401]);
      if (
        (await client.query('SELECT seed_key FROM seed_history WHERE seed_key = $1', [org.key]))
          .rows[0]
      ) {
        return { name: org.name, status: 'existing' as const };
      }
      const occupied = await client.query(
        'SELECT id FROM organizations WHERE id = $1 UNION ALL SELECT id FROM users WHERE lower(email) = ANY($2::text[])',
        [org.id, users.map((user) => user.email)],
      );
      if (occupied.rows.length)
        return {
          name: org.name,
          status: 'skipped' as const,
          reason: 'A reserved demo ID/email already exists; existing records were retained.',
        };
      await client.query('INSERT INTO organizations(id, name, email_domain) VALUES ($1, $2, $3)', [
        org.id,
        org.name,
        org.domain,
      ]);
      for (const user of users)
        await client.query(
          'INSERT INTO users(id, org_id, name, email, password_hash, role) VALUES ($1, $2, $3, $4, $5, $6)',
          [user.id, org.id, user.name, user.email, user.passwordHash, user.role],
        );
      const samples = [
        {
          title: 'Checkout fails after applying a discount',
          description:
            'A customer sees an error when combining their cart with a welcome code. Please investigate the checkout flow.',
          priority: 'urgent',
          status: 'open',
          assignee: null,
          age: 0,
          reply: null,
        },
        {
          title: 'Update the billing contact',
          description:
            'The finance team needs invoices sent to their new billing contact from next month.',
          priority: 'medium',
          status: 'in_progress',
          assignee: users[1].id,
          age: 45,
          reply: 'I have confirmed the new contact details and am updating the billing profile.',
        },
        {
          title: 'Clarify invoice export formats',
          description: 'Can the monthly invoice report be downloaded as both CSV and PDF?',
          priority: 'low',
          status: 'open',
          assignee: null,
          age: 90,
          reply: null,
        },
        {
          title: 'Webhook delivery retries',
          description:
            'Review duplicate delivery attempts and confirm the retry policy for successful requests.',
          priority: 'high',
          status: 'in_progress',
          assignee: users[0].id,
          age: 120,
          reply: 'We have reproduced the duplicate request and are reviewing the delivery logs.',
        },
        {
          title: 'Invite link expired',
          description:
            'A teammate could not accept an older invitation. A fresh invitation has been sent.',
          priority: 'medium',
          status: 'resolved',
          assignee: users[1].id,
          age: 240,
          reply: 'The new invitation is working. Please let us know if you need anything else.',
        },
        {
          title: 'Correct workspace display name',
          description:
            'The requested workspace display-name update has been completed and confirmed.',
          priority: 'low',
          status: 'closed',
          assignee: users[0].id,
          age: 480,
          reply: 'The display name has been corrected and verified.',
        },
      ];
      const responseDelay = Math.min(10, readSlaSettings().timeoutSeconds / 2);
      for (const sample of samples) {
        const id = randomUUID();
        await client.query(
          `INSERT INTO tickets(id, org_id, title, description, priority, status, assignee_id, created_by, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
             clock_timestamp() - ($9::int * INTERVAL '1 minute'), clock_timestamp() - ($9::int * INTERVAL '1 minute'))`,
          [
            id,
            org.id,
            sample.title,
            sample.description,
            sample.priority,
            sample.status,
            sample.assignee,
            users[0].id,
            sample.age,
          ],
        );
        if (sample.reply) {
          await client.query(
            `INSERT INTO comments(id, org_id, ticket_id, author_id, author_role, body, created_at)
             SELECT $1, org_id, id, $3, 'agent', $4, created_at + ($5::double precision * INTERVAL '1 second')
             FROM tickets WHERE id = $2 AND org_id = $6`,
            [randomUUID(), id, users[1].id, sample.reply, responseDelay, org.id],
          );
          await client.query(
            `UPDATE tickets SET first_response_at = created_at + ($2::double precision * INTERVAL '1 second') WHERE id = $1 AND org_id = $3`,
            [id, responseDelay, org.id],
          );
        }
      }
      await client.query('INSERT INTO seed_history(seed_key) VALUES ($1)', [org.key]);
      return { name: org.name, status: 'created' as const };
    });
    results.push(result);
  }
  return results;
}
