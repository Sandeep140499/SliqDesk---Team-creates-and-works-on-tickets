import type { PoolClient } from 'pg';

export async function initializeTicketSchema(client: PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS tickets (
      id UUID PRIMARY KEY,
      org_id UUID NOT NULL REFERENCES organizations(id),
      title TEXT NOT NULL CHECK (char_length(title) BETWEEN 3 AND 160),
      description TEXT NOT NULL CHECK (char_length(description) BETWEEN 1 AND 10000),
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
      priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
      assignee_id UUID,
      created_by UUID NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      first_response_at TIMESTAMPTZ,
      overdue BOOLEAN NOT NULL DEFAULT FALSE,
      overdue_at TIMESTAMPTZ,
      UNIQUE (org_id, id),
      FOREIGN KEY (org_id, assignee_id) REFERENCES users(org_id, id),
      FOREIGN KEY (org_id, created_by) REFERENCES users(org_id, id)
    );
    CREATE TABLE IF NOT EXISTS comments (
      id UUID PRIMARY KEY,
      org_id UUID NOT NULL,
      ticket_id UUID NOT NULL,
      author_id UUID NOT NULL,
      author_role TEXT NOT NULL CHECK (author_role IN ('admin', 'agent')),
      body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 5000),
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      FOREIGN KEY (org_id, ticket_id) REFERENCES tickets(org_id, id),
      FOREIGN KEY (org_id, author_id) REFERENCES users(org_id, id)
    );
    CREATE INDEX IF NOT EXISTS tickets_org_created ON tickets(org_id, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS tickets_org_overdue_inbox ON tickets(org_id, overdue DESC, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS tickets_org_status ON tickets(org_id, status, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS tickets_org_priority ON tickets(org_id, priority, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS tickets_org_assignee ON tickets(org_id, assignee_id, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS comments_ticket_order ON comments(org_id, ticket_id, created_at, id);
    CREATE INDEX IF NOT EXISTS tickets_sla_pending ON tickets(created_at)
      WHERE first_response_at IS NULL AND overdue = FALSE AND priority IN ('high', 'urgent');
  `);
}
