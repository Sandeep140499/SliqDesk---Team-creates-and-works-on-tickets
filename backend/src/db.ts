import { Pool, type PoolClient, type QueryResultRow } from 'pg';
import { initializeTicketSchema } from './ticket-schema.js';
import { initializeRealtimeSchema } from './realtime-schema.js';

export class Store {
  readonly pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({
      connectionString,
      max: 10,
      connectionTimeoutMillis: 5000,
    });
    this.pool.on('error', (error) => {
      console.error('Database pool error:', error.message);
    });
  }

  async initialize() {
    await this.transaction(async (client) => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS organizations (
          id UUID PRIMARY KEY,
          name TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS users (
          id UUID PRIMARY KEY,
          org_id UUID NOT NULL REFERENCES organizations(id),
          name TEXT NOT NULL,
          email TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('admin', 'agent', 'viewer')),
          removed_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (org_id, id)
        );

        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY,
          org_id UUID NOT NULL,
          user_id UUID NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          FOREIGN KEY (org_id, user_id) REFERENCES users(org_id, id)
        );

        CREATE UNIQUE INDEX IF NOT EXISTS active_email
          ON users(lower(email)) WHERE removed_at IS NULL;
        CREATE INDEX IF NOT EXISTS users_org ON users(org_id, removed_at);
        CREATE INDEX IF NOT EXISTS sessions_user ON sessions(org_id, user_id);
        CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);

        ALTER TABLE organizations ADD COLUMN IF NOT EXISTS email_domain TEXT;
        UPDATE organizations o SET email_domain = (
          SELECT split_part(lower(u.email), '@', 2) FROM users u
          WHERE u.org_id = o.id AND u.role = 'admin'
          ORDER BY u.created_at, u.id LIMIT 1
        ) WHERE o.email_domain IS NULL;
      `);
      await initializeTicketSchema(client);
      await initializeRealtimeSchema(client);
    });
  }

  async get<T extends QueryResultRow>(sql: string, ...values: unknown[]): Promise<T | undefined> {
    const result = await this.pool.query<T>(sql, values);
    return result.rows[0];
  }

  async all<T extends QueryResultRow>(sql: string, ...values: unknown[]): Promise<T[]> {
    const result = await this.pool.query<T>(sql, values);
    return result.rows;
  }

  run(sql: string, ...values: unknown[]) {
    return this.pool.query(sql, values);
  }

  async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  close() {
    return this.pool.end();
  }
}
