import { useCallback, useState, type FormEvent } from 'react';
import {
  KeyRound,
  LifeBuoy,
  MessageSquare,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  Users,
} from 'lucide-react';
import { roles, type DeskEvent, type Role, type User } from './types';
import { api } from './api';
import {
  Avatar,
  Empty,
  Modal,
  errorMessage,
  shortTime,
  titleCase,
  ticketReference,
} from './components';

export function Members({
  members,
  user,
  refresh,
  notify,
}: {
  members: User[];
  user: User;
  refresh: () => void;
  notify: (message: string) => void;
}) {
  const [pending, setPending] = useState<string | null>(null);
  const [removing, setRemoving] = useState<User | null>(null);
  const [resetting, setResetting] = useState<User | null>(null);
  const [resetError, setResetError] = useState('');
  const closeReset = useCallback(() => {
    setResetting(null);
    setResetError('');
  }, []);
  const close = useCallback(() => setRemoving(null), []);
  async function change(member: User, role: Role) {
    setPending(member.id);
    try {
      await api(`/members/${member.id}/role`, 'PATCH', { role });
      refresh();
      notify(`${member.name} now has ${titleCase(role)} access.`);
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      setPending(null);
    }
  }
  async function remove() {
    if (!removing) return;
    setPending(removing.id);
    try {
      await api(`/members/${removing.id}`, 'DELETE');
      refresh();
      setRemoving(null);
      notify('Member removed. Their conversation history is preserved.');
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      setPending(null);
    }
  }
  const lastAdmin = members.filter((m) => m.role === 'admin').length === 1;
  async function resetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!resetting) return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get('password') ?? '');
    if (password !== String(form.get('confirmation') ?? '')) {
      setResetError('The passwords do not match.');
      return;
    }
    setPending(resetting.id);
    setResetError('');
    try {
      await api(`/members/${resetting.id}/password`, 'PATCH', { password });
      notify(`Password updated for ${resetting.name}. Existing sessions were signed out.`);
      closeReset();
      refresh();
    } catch (error) {
      setResetError(errorMessage(error));
    } finally {
      setPending(null);
    }
  }
  return (
    <>
      <section className="members-section">
        <div className="ticket-section-title">
          <h2>
            Your team <span>{members.length}</span>
          </h2>
          <span>
            <ShieldCheck size={14} />
            Admin-only member management
          </span>
        </div>
        <div className="table-scroll">
          <table className="members-table">
            <thead>
              <tr>
                <th>Team member</th>
                <th>Email address</th>
                <th>Role</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id}>
                  <td>
                    <span className="member-name">
                      <Avatar name={m.name} />
                      <strong>
                        {m.name}
                        {m.id === user.id && <small>You</small>}
                      </strong>
                    </span>
                  </td>
                  <td>{m.email}</td>
                  <td>
                    <select
                      aria-label={`Role for ${m.name}`}
                      value={m.role}
                      onChange={(e) => change(m, e.target.value as Role)}
                      disabled={pending === m.id || (lastAdmin && m.role === 'admin')}
                    >
                      {roles.map((role) => (
                        <option key={role} value={role}>
                          {titleCase(role)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <button
                      className="icon-button"
                      aria-label={`Reset password for ${m.name}`}
                      title="Reset password"
                      disabled={Boolean(pending) || m.id === user.id}
                      onClick={() => {
                        setResetError('');
                        setResetting(m);
                      }}
                    >
                      <KeyRound size={16} />
                    </button>
                    <button
                      className="icon-button danger"
                      aria-label={`Remove ${m.name}`}
                      disabled={pending === m.id || (lastAdmin && m.role === 'admin')}
                      onClick={() => setRemoving(m)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <div className="role-cards">
        {[
          {
            role: 'Admin',
            description: 'Manage members and work on any ticket.',
            icon: ShieldCheck,
          },
          {
            role: 'Agent',
            description:
              'Work only on assigned tickets. Admins assign work and control resolved status.',
            icon: LifeBuoy,
          },
          {
            role: 'Viewer',
            description:
              'Create requests and track all company tickets. Existing-ticket updates are read-only.',
            icon: Users,
          },
        ].map((r) => (
          <div key={r.role}>
            <r.icon size={22} />
            <h3>{r.role}</h3>
            <p>{r.description}</p>
          </div>
        ))}
      </div>
      <p className="form-hint">
        Your organization always needs at least one admin. Removed members immediately lose access.
      </p>
      {resetting && (
        <Modal
          title={`Reset password for ${resetting.name}`}
          subtitle="Choose a new login password for this member. Existing sessions will be signed out."
          close={closeReset}
        >
          <form onSubmit={resetPassword}>
            <p className="form-hint">Account: {resetting.email}</p>
            <label>
              New password
              <input
                name="password"
                type="password"
                autoComplete="new-password"
                required
                minLength={10}
                maxLength={128}
              />
            </label>
            <label>
              Confirm new password
              <input
                name="confirmation"
                type="password"
                autoComplete="new-password"
                required
                minLength={10}
                maxLength={128}
              />
            </label>
            {resetError && (
              <div className="form-error" role="alert">
                {resetError}
              </div>
            )}
            <footer className="modal-actions">
              <button
                className="button secondary"
                type="button"
                disabled={Boolean(pending)}
                onClick={closeReset}
              >
                Cancel
              </button>
              <button className="button primary" disabled={Boolean(pending)}>
                Reset password
              </button>
            </footer>
          </form>
        </Modal>
      )}
      {removing && (
        <Modal
          title={`Remove ${removing.name}?`}
          subtitle="Their access will end immediately. Ticket and comment history will be kept."
          close={close}
        >
          <div className="remove-confirm">
            <p>
              Previous assignments stay in ticket history. Reassign their open work to another
              teammate.
            </p>
            <footer className="modal-actions">
              <button className="button secondary" onClick={close}>
                Keep member
              </button>
              <button className="button danger-button" onClick={remove} disabled={Boolean(pending)}>
                Remove member
              </button>
            </footer>
          </div>
        </Modal>
      )}
    </>
  );
}

export function Activity({
  events,
  openTicket,
}: {
  events: DeskEvent[];
  openTicket: (id: string) => void;
}) {
  const labels: Record<string, string> = {
    'ticket.created': 'A ticket was created',
    'ticket.updated': 'A ticket was updated',
    'comment.created': 'A comment was added',
    'ticket.overdue': 'A response target was missed',
    'members.changed': 'Team membership was updated',
  };
  return (
    <section className="activity-section">
      <div className="ticket-section-title">
        <h2>Latest activity</h2>
        <span>Last 50 workspace events</span>
      </div>
      {events.length ? (
        events.map((event) => {
          const ticketId =
            typeof event.payload.ticketId === 'string' ? event.payload.ticketId : null;
          return (
            <div className="activity-item" key={event.id}>
              <span className={`activity-icon ${event.type === 'ticket.overdue' ? 'alert' : ''}`}>
                {event.type === 'ticket.overdue' ? (
                  <TriangleAlert size={17} />
                ) : event.type === 'members.changed' ? (
                  <Users size={17} />
                ) : (
                  <MessageSquare size={17} />
                )}
              </span>
              <div>
                <p>{labels[event.type] || 'Workspace updated'}</p>
                {ticketId && (
                  <button onClick={() => openTicket(ticketId)}>
                    #{ticketReference(ticketId)} · {event.ticketTitle || 'View conversation'}
                  </button>
                )}
              </div>
              <time>{shortTime(event.createdAt)}</time>
            </div>
          );
        })
      ) : (
        <Empty title="Your story starts here.">
          Tickets, replies, member changes and SLA alerts appear as your team works.
        </Empty>
      )}
    </section>
  );
}
