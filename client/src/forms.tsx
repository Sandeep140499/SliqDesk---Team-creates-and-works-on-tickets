import { useState, type FormEvent } from 'react';
import { LoaderCircle, Plus, Users } from 'lucide-react';
import { priorities, roles, type Ticket, type Assignee } from './types';
import { api } from './api';
import { Modal, errorMessage, titleCase } from './components';
export function NewTicket({
  close,
  members,
  done,
  allowAssignment = true,
}: {
  close: () => void;
  members: Assignee[];
  done: (id: string) => void;
  allowAssignment?: boolean;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      const result = await api<{ ticket: Ticket }>('/tickets', 'POST', {
        title: form.get('title'),
        description: form.get('description'),
        priority: form.get('priority'),
        assigneeId: allowAssignment ? form.get('assigneeId') || null : null,
      });
      done(result.ticket.id);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="Start a new conversation"
      subtitle="A little detail now makes support a little smoother."
      close={close}
    >
      <form onSubmit={submit}>
        <label>
          Ticket subject
          <input
            name="title"
            placeholder="What can we help with?"
            required
            minLength={3}
            maxLength={160}
          />
        </label>
        <label>
          Description
          <textarea
            name="description"
            placeholder="Tell your team what’s happening. Include any helpful context…"
            required
            minLength={1}
            maxLength={10000}
            rows={5}
          />
        </label>
        <div className="form-row">
          <label>
            Priority
            <select name="priority" defaultValue="medium">
              {priorities.map((p) => (
                <option key={p} value={p}>
                  {titleCase(p)}
                </option>
              ))}
            </select>
          </label>
          {allowAssignment && (
            <label>
              Assign to
              <select name="assigneeId">
                <option value="">Unassigned</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {!allowAssignment && (
          <p className="form-hint">
            Your ticket starts unassigned. An Admin will assign it to the right teammate. You can
            track its status in the company inbox.
          </p>
        )}
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        <footer className="modal-actions">
          <button type="button" className="button secondary" onClick={close}>
            Cancel
          </button>
          <button className="button primary" disabled={busy}>
            {busy ? <LoaderCircle size={16} className="spin" /> : <Plus size={16} />}Create ticket
          </button>
        </footer>
      </form>
    </Modal>
  );
}
export function NewMember({
  close,
  done,
  organizationDomain,
}: {
  close: () => void;
  done: () => void;
  organizationDomain: string;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [username, setUsername] = useState('');
  const [usernameEdited, setUsernameEdited] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await api('/members', 'POST', {
        name: form.get('name'),
        username: form.get('username'),
        password: form.get('password'),
        role: form.get('role'),
      });
      done();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="A new face at the desk"
      subtitle="Create an account and share the login details with your teammate."
      close={close}
    >
      <form onSubmit={submit}>
        <label>
          Full name
          <input
            name="name"
            required
            minLength={2}
            maxLength={80}
            placeholder="Jamie Chen"
            autoComplete="off"
            onChange={(e) => {
              if (!usernameEdited)
                setUsername(
                  e.target.value
                    .trim()
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, '.')
                    .replace(/^\.+|\.+$/g, '')
                    .slice(0, 64),
                );
            }}
          />
        </label>
        <label>
          Username
          <span className="email-composer">
            <input
              aria-label="Username"
              name="username"
              value={username}
              onChange={(e) => {
                setUsernameEdited(true);
                setUsername(e.target.value.toLowerCase());
              }}
              maxLength={64}
              required
              pattern="[a-z0-9]([a-z0-9._+\-]*[a-z0-9])?"
              placeholder="jamie"
              autoComplete="off"
              aria-describedby="member-email-preview"
            />
            <span className="email-suffix">@{organizationDomain}</span>
          </span>
        </label>
        <p className="form-hint" id="member-email-preview">
          Login email:{' '}
          <strong>
            {username || 'username'}@{organizationDomain}
          </strong>
          . Enter only the username; the company domain is added automatically.
        </p>
        <div className="form-row">
          <label>
            Role
            <select name="role" defaultValue="agent">
              {roles.map((r) => (
                <option key={r} value={r}>
                  {titleCase(r)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Initial password
            <input
              name="password"
              type="password"
              required
              minLength={10}
              maxLength={128}
              autoComplete="new-password"
              placeholder="At least 10 characters"
            />
          </label>
        </div>
        <p className="form-hint">
          The member can log in immediately with this email and initial password. No second setup
          step is required. Admins manage the team; Agents work on assigned tickets; Viewers create
          requests and track company tickets.
        </p>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        <footer className="modal-actions">
          <button className="button secondary" type="button" onClick={close}>
            Cancel
          </button>
          <button className="button primary" disabled={busy}>
            {busy ? <LoaderCircle className="spin" size={16} /> : <Users size={16} />}Add member
          </button>
        </footer>
      </form>
    </Modal>
  );
}
