import type { Store } from './db.js';

export function readSlaSettings(env: NodeJS.ProcessEnv = process.env) {
  function integer(name: string, fallback: number, minimum: number, maximum: number) {
    const value = Number(env[name] ?? fallback);
    if (!Number.isInteger(value) || value < minimum || value > maximum) {
      throw new Error(`${name} must be an integer between ${minimum} and ${maximum}.`);
    }
    return value;
  }
  return {
    timeoutSeconds: integer('SLA_TIMEOUT_SECONDS', 60, 1, 604_800),
    pollIntervalMs: integer('SLA_POLL_INTERVAL_MS', 5_000, 250, 60_000),
  };
}

export async function runSlaSweep(
  store: Store,
  timeoutSeconds: number,
  batchSize = 100,
): Promise<number> {
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 604_800)
    throw new Error('Invalid SLA timeout.');
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1_000)
    throw new Error('Invalid SLA batch size.');
  const organizations = await store.all<{ orgId: string }>(
    `SELECT DISTINCT t.org_id AS "orgId" FROM tickets t
     WHERE t.overdue = FALSE AND t.priority IN ('high', 'urgent') AND t.status <> 'closed'
       AND t.created_at <= clock_timestamp() - ($1::int * INTERVAL '1 second')
       AND NOT EXISTS (
         SELECT 1 FROM comments c WHERE c.org_id = t.org_id AND c.ticket_id = t.id
           AND c.author_role IN ('admin', 'agent') AND c.created_at >= t.created_at
           AND c.created_at <= t.created_at + ($1::int * INTERVAL '1 second')
       )
     ORDER BY t.org_id LIMIT $2`,
    timeoutSeconds,
    batchSize,
  );
  let flagged = 0;
  for (const organization of organizations) {
    flagged += await store.transaction(async (client) => {
      const lock = await client.query(
        'SELECT id FROM organizations WHERE id = $1 FOR UPDATE SKIP LOCKED',
        [organization.orgId],
      );
      if (!lock.rows[0]) return 0;
      const result = await client.query(
        `WITH due AS (
           SELECT t.id FROM tickets t WHERE t.org_id = $1 AND t.overdue = FALSE
             AND t.priority IN ('high', 'urgent') AND t.status <> 'closed'
             AND t.created_at <= clock_timestamp() - ($2::int * INTERVAL '1 second')
             AND NOT EXISTS (
               SELECT 1 FROM comments c WHERE c.org_id = t.org_id AND c.ticket_id = t.id
                 AND c.author_role IN ('admin', 'agent') AND c.created_at >= t.created_at
                 AND c.created_at <= t.created_at + ($2::int * INTERVAL '1 second')
             )
           ORDER BY t.created_at, t.id LIMIT $3 FOR UPDATE OF t SKIP LOCKED
         )
         UPDATE tickets t SET overdue = TRUE, overdue_at = clock_timestamp(), updated_at = clock_timestamp()
         FROM due WHERE t.id = due.id AND t.org_id = $1 RETURNING t.id`,
        [organization.orgId, timeoutSeconds, batchSize],
      );
      return result.rowCount ?? 0;
    });
  }
  return flagged;
}
