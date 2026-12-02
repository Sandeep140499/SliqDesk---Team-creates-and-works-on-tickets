import type { PoolClient } from 'pg';

export async function initializeRealtimeSchema(client: PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS events (
      id BIGSERIAL PRIMARY KEY,
      org_id UUID NOT NULL REFERENCES organizations(id),
      type TEXT NOT NULL CHECK (type IN (
        'ticket.created', 'ticket.updated', 'ticket.overdue', 'comment.created', 'members.changed'
      )),
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX IF NOT EXISTS events_org_cursor ON events(org_id, id);
    CREATE INDEX IF NOT EXISTS tickets_sla_due ON tickets(created_at, org_id, id)
      WHERE overdue = FALSE AND priority IN ('high', 'urgent') AND status <> 'closed';

    CREATE OR REPLACE FUNCTION sliq_publish_event()
    RETURNS TRIGGER LANGUAGE plpgsql SET search_path FROM CURRENT
    AS $sliq_event$
    DECLARE
      event_type TEXT;
      event_payload JSONB;
    BEGIN
      -- Event IDs must follow commit order within each tenant.
      PERFORM id FROM organizations WHERE id = NEW.org_id FOR UPDATE;
      IF TG_TABLE_NAME = 'tickets' THEN
        IF TG_OP = 'INSERT' THEN
          event_type := 'ticket.created';
        ELSIF NEW.overdue = TRUE AND OLD.overdue = FALSE THEN
          event_type := 'ticket.overdue';
        ELSE
          event_type := 'ticket.updated';
        END IF;
        event_payload := jsonb_build_object('ticketId', NEW.id);
        IF TG_OP = 'UPDATE' AND NEW.assignee_id IS DISTINCT FROM OLD.assignee_id THEN
          event_payload := event_payload || jsonb_build_object('previousAssigneeId', OLD.assignee_id);
        END IF;
        IF event_type = 'ticket.overdue' THEN
          event_payload := event_payload || jsonb_build_object('priority', NEW.priority, 'overdueAt', NEW.overdue_at);
        END IF;
      ELSIF TG_TABLE_NAME = 'comments' THEN
        event_type := 'comment.created';
        event_payload := jsonb_build_object('ticketId', NEW.ticket_id, 'commentId', NEW.id);
      ELSIF TG_TABLE_NAME = 'users' THEN
        event_type := 'members.changed';
        event_payload := jsonb_build_object('memberId', NEW.id);
      ELSE
        RETURN NEW;
      END IF;
      INSERT INTO events(org_id, type, payload) VALUES (NEW.org_id, event_type, event_payload);
      RETURN NEW;
    END;
    $sliq_event$;

    DO $sliq_triggers$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'tickets'::regclass AND tgname = 'sliq_ticket_events') THEN
        CREATE TRIGGER sliq_ticket_events AFTER INSERT OR UPDATE ON tickets
          FOR EACH ROW EXECUTE FUNCTION sliq_publish_event();
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'comments'::regclass AND tgname = 'sliq_comment_events') THEN
        CREATE TRIGGER sliq_comment_events AFTER INSERT ON comments
          FOR EACH ROW EXECUTE FUNCTION sliq_publish_event();
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'users'::regclass AND tgname = 'sliq_member_events') THEN
        CREATE TRIGGER sliq_member_events AFTER INSERT OR UPDATE ON users
          FOR EACH ROW EXECUTE FUNCTION sliq_publish_event();
      END IF;
    END;
    $sliq_triggers$;
  `);
}
