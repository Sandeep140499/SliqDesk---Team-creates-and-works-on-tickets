import { useState, type FormEvent } from 'react';
import { LoaderCircle, Plus, Users } from 'lucide-react';
import { priorities, roles, type Ticket, type Assignee } from './types';
import { api } from './api';
import { Modal, errorMessage, titleCase } from './components';
export function NewTicket({
  close,
  members,
  done,
}: {
  close: () => void;
  members: Assignee[];
  done: (id: string) => void;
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
        assigneeId: form.get('assigneeId') || null,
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
        </div>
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
export function NewMember({ close, done }: { close: () => void; done: () => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await api('/members', 'POST', Object.fromEntries(form));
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
          />
        </label>
        <label>
          Email address
          <input
            name="email"
            type="email"
            maxLength={254}
            required
            placeholder="jamie@yourcompany.com"
            autoComplete="off"
          />
        </label>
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
          step is required. Admins manage the team; Agents work on tickets; Viewers read
          conversations.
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
