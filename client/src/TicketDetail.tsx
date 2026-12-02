import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, Clock3, LoaderCircle, Send, ShieldCheck, X } from 'lucide-react';
import {
  priorities,
  transitions,
  type Comment,
  type Priority,
  type Status,
  type Ticket,
  type User,
  type Assignee,
  type Pagination,
} from './types';
import { api, ApiError } from './api';
import {
  Avatar,
  Badge,
  PriorityTag,
  errorMessage,
  shortTime,
  statusLabel,
  titleCase,
  ticketReference,
} from './components';

export function TicketDetail({
  id,
  user,
  members,
  epoch,
  slaSeconds,
  close,
  refresh,
  notify,
}: {
  id: string;
  user: User;
  members: Assignee[];
  epoch: number;
  slaSeconds: number;
  close: () => void;
  refresh: () => void;
  notify: (value: string) => void;
}) {
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [error, setError] = useState('');
  const [ticketError, setTicketError] = useState('');
  const [commentError, setCommentError] = useState('');
  const [commentsLoading, setCommentsLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const [body, setBody] = useState('');
  const [draft, setDraft] = useState<{ status: Status; priority: Priority; assigneeId: string }>({
    status: 'open',
    priority: 'medium',
    assigneeId: '',
  });
  const [dirty, setDirty] = useState(false);
  const draftVersion = useRef('');
  const [remoteChanged, setRemoteChanged] = useState(false);
  const [commentPage, setCommentPage] = useState(1);
  const [commentTotal, setCommentTotal] = useState(0);
  const stickToLatest = useRef(true);
  const [now, setNow] = useState(Date.now());
  const dirtyRef = useRef(false);
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  useEffect(() => {
    setTicket(null);
    setComments([]);
    setCommentTotal(0);
    setCommentPage(1);
    setBody('');
    setDirty(false);
    dirtyRef.current = false;
    setRemoteChanged(false);
    setError('');
    setTicketError('');
    setCommentError('');
    setCommentsLoading(true);
    stickToLatest.current = true;
    panelRef.current?.scrollTo?.(0, 0);
  }, [id]);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    api<{ ticket: Ticket }>(`/tickets/${id}`, 'GET', undefined, signal)
      .then(({ ticket: latest }) => {
        if (signal.aborted) return;
        setTicket(latest);
        setTicketError('');
        const canEdit =
          latest.status !== 'closed' &&
          (user.role === 'admin' || (user.role === 'agent' && latest.assigneeId === user.id));
        if (!dirtyRef.current || !canEdit) {
          setDraft({
            status: latest.status,
            priority: latest.priority,
            assigneeId: latest.assigneeId || '',
          });
          draftVersion.current = latest.updatedAt;
          setRemoteChanged(false);
          if (!canEdit) {
            setDirty(false);
            dirtyRef.current = false;
          }
        } else if (latest.updatedAt !== draftVersion.current) setRemoteChanged(true);
      })
      .catch((error: unknown) => {
        if (signal.aborted) return;
        setTicketError(errorMessage(error));
        if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
          setTicket(null);
          setComments([]);
          setBody('');
          setDirty(false);
          dirtyRef.current = false;
        }
      });
    return () => controller.abort();
  }, [id, epoch, retry, user.id, user.role]);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    setCommentsLoading(true);
    api<{ comments: Comment[]; pagination: Pagination }>(
      `/tickets/${id}/comments?page=${commentPage}&limit=20`,
      'GET',
      undefined,
      signal,
    )
      .then((conversation) => {
        if (signal.aborted) return;
        setCommentTotal(conversation.pagination.total);
        const lastPage = Math.max(1, conversation.pagination.totalPages);
        if (stickToLatest.current && commentPage !== lastPage) setCommentPage(lastPage);
        else setComments(conversation.comments);
        setCommentError('');
      })
      .catch((error: unknown) => {
        if (signal.aborted) return;
        setCommentError(errorMessage(error));
        if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
          setTicket(null);
          setComments([]);
          setBody('');
          setTicketError(errorMessage(error));
        }
      })
      .finally(() => {
        if (!signal.aborted) setCommentsLoading(false);
      });
    return () => controller.abort();
  }, [id, epoch, retry, commentPage, user.id, user.role]);
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      if (e.key === 'Tab') {
        const items = Array.from(
          panelRef.current?.querySelectorAll<HTMLElement>(
            'button:not(:disabled),input,textarea,select:not(:disabled)',
          ) || [],
        );
        if (
          e.shiftKey &&
          (document.activeElement === items[0] || document.activeElement === panelRef.current)
        ) {
          e.preventDefault();
          items.at(-1)?.focus();
        } else if (!e.shiftKey && document.activeElement === items.at(-1)) {
          e.preventDefault();
          items[0]?.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus();
    };
  }, [close]);
  const editable =
    ticket &&
    ticket.status !== 'closed' &&
    (user.role === 'admin' || (user.role === 'agent' && ticket.assigneeId === user.id));
  const canChangeStatus = Boolean(
    editable &&
    ticket &&
    (user.role === 'admin' || (ticket.status !== 'resolved' && ticket.assigneeId === user.id)),
  );
  async function save() {
    if (!ticket) return;
    setSaving(true);
    setError('');
    try {
      const result = await api<{ ticket: Ticket }>(`/tickets/${id}`, 'PATCH', {
        ...draft,
        assigneeId: draft.assigneeId || null,
        expectedUpdatedAt: draftVersion.current,
      });
      const updated = result.ticket;
      setTicket(updated);
      setDirty(false);
      dirtyRef.current = false;
      draftVersion.current = updated.updatedAt;
      setRemoteChanged(false);
      refresh();
      notify('Ticket updated. Your team is in the loop.');
    } catch (error) {
      setError(errorMessage(error));
      if (error instanceof ApiError && error.code === 'TICKET_CHANGED') {
        setRemoteChanged(true);
        refresh();
      }
    } finally {
      setSaving(false);
    }
  }
  async function comment(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    setSaving(true);
    setError('');
    try {
      await api(`/tickets/${id}/comments`, 'POST', { body });
      setBody('');
      stickToLatest.current = true;
      setCommentPage(Math.max(1, Math.ceil((commentTotal + 1) / 20)));
      refresh();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }
  function field(key: keyof typeof draft, value: string) {
    setDraft((d) => ({ ...d, [key]: value }));
    setDirty(true);
    dirtyRef.current = true;
  }
  const dueAt = ticket ? Date.parse(ticket.createdAt) + slaSeconds * 1000 : 0;
  const seconds = Math.max(0, Math.ceil((dueAt - now) / 1000));
  return (
    <div
      className="detail-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section
        className="detail-panel"
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Ticket details"
      >
        <header className="detail-top">
          <button className="back-button" onClick={close}>
            Back to inbox
          </button>
          <button className="icon-button" aria-label="Close ticket details" onClick={close}>
            <X size={19} />
          </button>
        </header>
        {!ticket ? (
          <div className="loading-state" role={ticketError ? 'alert' : 'status'}>
            {ticketError ? (
              <>
                <p>{ticketError}</p>
                <button className="button secondary" onClick={() => setRetry((value) => value + 1)}>
                  Retry ticket
                </button>
              </>
            ) : (
              <>
                <LoaderCircle className="spin" />
                <span>Loading ticket…</span>
              </>
            )}
          </div>
        ) : (
          <>
            <div className="detail-heading">
              <span className="section-kicker">CONVERSATION #{ticketReference(ticket.id)}</span>
              <h2>{ticket.title}</h2>
              <div>
                <Badge status={ticket.status} />
                <PriorityTag value={ticket.priority} />
              </div>
            </div>
            <div className="detail-content">
              {ticketError && (
                <div className="form-error" role="alert">
                  {ticketError}
                  <button className="text-button" onClick={() => setRetry((value) => value + 1)}>
                    Retry ticket
                  </button>
                </div>
              )}
              <div className="ticket-meta">
                <span>
                  Created by <strong>{ticket.creatorName}</strong>
                </span>
                <time>{new Date(ticket.createdAt).toLocaleString()}</time>
              </div>
              <p className="ticket-description">{ticket.description}</p>
              {['high', 'urgent'].includes(ticket.priority) && (
                <div className={`sla-detail ${ticket.overdue ? 'breached' : ''}`}>
                  <Clock3 size={17} />
                  {ticket.overdue
                    ? 'SLA breached · first response was overdue.'
                    : ticket.firstResponseAt
                      ? Date.parse(ticket.firstResponseAt) <= dueAt
                        ? 'First response received within the SLA window.'
                        : 'First response arrived after the SLA deadline.'
                      : ticket.status === 'closed'
                        ? 'This conversation is closed.'
                        : seconds === 0
                          ? 'The first-response deadline has passed.'
                          : `First response due in ${Math.floor(seconds / 60)}m ${seconds % 60}s · ${slaSeconds}s target`}
                </div>
              )}
              <div className="ticket-properties">
                <h3>Ticket details</h3>
                <div className="property-grid">
                  <label>
                    Status
                    <select
                      value={draft.status}
                      onChange={(e) => field('status', e.target.value)}
                      disabled={!canChangeStatus || saving}
                    >
                      <option value={ticket.status}>{statusLabel[ticket.status]}</option>
                      {transitions[ticket.status].map((s) => (
                        <option key={s} value={s}>
                          {statusLabel[s]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Priority
                    <select
                      value={draft.priority}
                      onChange={(e) => field('priority', e.target.value)}
                      disabled={!editable || saving}
                    >
                      {priorities.map((p) => (
                        <option key={p} value={p}>
                          {titleCase(p)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Assignee
                    <select
                      value={draft.assigneeId}
                      onChange={(e) => field('assigneeId', e.target.value)}
                      disabled={!editable || user.role !== 'admin' || saving}
                    >
                      <option value="">Unassigned</option>
                      {ticket.assigneeId && !members.some((m) => m.id === ticket.assigneeId) && (
                        <option value={ticket.assigneeId}>
                          {ticket.assigneeName} (unavailable)
                        </option>
                      )}
                      {members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {editable && !canChangeStatus && (
                  <p className="permission-hint">
                    {ticket.status === 'resolved'
                      ? 'Only an Admin can reopen or close a resolved ticket.'
                      : 'An Admin manages ticket assignments.'}
                  </p>
                )}
                {editable && dirty && (
                  <div className="save-row">
                    <button
                      className="text-button"
                      onClick={() => {
                        setDirty(false);
                        dirtyRef.current = false;
                        setDraft({
                          status: ticket.status,
                          priority: ticket.priority,
                          assigneeId: ticket.assigneeId || '',
                        });
                        draftVersion.current = ticket.updatedAt;
                        setRemoteChanged(false);
                      }}
                    >
                      Discard changes
                    </button>
                    <button
                      className="button primary"
                      onClick={save}
                      disabled={saving || remoteChanged}
                    >
                      {saving ? <LoaderCircle className="spin" size={15} /> : <Check size={15} />}
                      Save changes
                    </button>
                  </div>
                )}
                {!editable && (
                  <p className="permission-hint">
                    <ShieldCheck size={13} />
                    {ticket.status === 'closed'
                      ? 'This conversation is closed and cannot be changed.'
                      : user.role === 'viewer'
                        ? 'You can track this ticket. An Admin or its assigned Agent manages updates.'
                        : 'This ticket is no longer assigned to you.'}
                  </p>
                )}
              </div>
              {remoteChanged && (
                <div className="form-error" role="alert">
                  This ticket changed while you were editing.
                  <button
                    className="text-button"
                    onClick={() => {
                      setDirty(false);
                      dirtyRef.current = false;
                      setRemoteChanged(false);
                      refresh();
                    }}
                  >
                    Reload latest version
                  </button>
                </div>
              )}
              {error && (
                <div className="form-error" role="alert">
                  {error}
                  {error.includes('changed') && (
                    <button
                      className="text-button"
                      onClick={() => {
                        setDirty(false);
                        dirtyRef.current = false;
                        refresh();
                      }}
                    >
                      Reload ticket
                    </button>
                  )}
                </div>
              )}
              <section className="conversation">
                <h3>
                  Conversation <span>{commentTotal}</span>
                </h3>
                {commentError ? (
                  <div className="form-error" role="alert">
                    Comments could not be loaded. {commentError}
                    <button className="text-button" onClick={() => setRetry((value) => value + 1)}>
                      Retry comments
                    </button>
                  </div>
                ) : commentsLoading && !comments.length ? (
                  <p className="no-comments" role="status">
                    Loading comments…
                  </p>
                ) : comments.length ? (
                  comments.map((c) => (
                    <article className="comment" key={c.id}>
                      <Avatar name={c.authorName} />
                      <div>
                        <header>
                          <strong>{c.authorName}</strong>
                          <span>{titleCase(c.authorRole)}</span>
                          <time>{shortTime(c.createdAt)}</time>
                        </header>
                        <p>{c.body}</p>
                      </div>
                    </article>
                  ))
                ) : (
                  <p className="no-comments">
                    No replies yet. A thoughtful first response goes a long way.
                  </p>
                )}
                {commentTotal > 20 && (
                  <div className="comment-pagination">
                    <button
                      className="button secondary"
                      disabled={commentPage <= 1}
                      onClick={() => {
                        stickToLatest.current = false;
                        setCommentPage((page) => page - 1);
                      }}
                    >
                      Older comments
                    </button>
                    <span>
                      Page {commentPage} of {Math.max(1, Math.ceil(commentTotal / 20))}
                    </span>
                    <button
                      className="button secondary"
                      disabled={commentPage >= Math.ceil(commentTotal / 20)}
                      onClick={() => {
                        const next = commentPage + 1;
                        stickToLatest.current = next === Math.ceil(commentTotal / 20);
                        setCommentPage(next);
                      }}
                    >
                      Newer comments
                    </button>
                  </div>
                )}
              </section>
              {editable && (
                <form className="comment-form" onSubmit={comment}>
                  <label htmlFor="comment-body">Keep the conversation going</label>
                  <textarea
                    id="comment-body"
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    placeholder="Write a helpful reply…"
                    rows={4}
                    maxLength={5000}
                    required
                  />
                  <footer>
                    <span>
                      <ShieldCheck size={13} />
                      Visible to your team
                    </span>
                    <button className="button primary" disabled={saving || !body.trim()}>
                      <Send size={14} />
                      Add comment
                    </button>
                  </footer>
                </form>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
