import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  Check,
  CheckCheck,
  ChevronRight,
  CircleHelp,
  Clock3,
  Ellipsis,
  Inbox,
  LayoutGrid,
  LifeBuoy,
  LoaderCircle,
  LogOut,
  MessageSquare,
  Plus,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Ticket as TicketIcon,
  TriangleAlert,
  Users,
  X,
} from 'lucide-react';
import {
  priorities,
  statuses,
  type Assignee,
  type DeskEvent,
  type EventSnapshot,
  type Notification,
  type Pagination,
  type Stats,
  type Ticket,
  type User,
} from './types';
import { api, ApiError } from './api';
import { Auth, type Session } from './Auth';
import {
  Avatar,
  Badge,
  Empty,
  Logo,
  PriorityTag,
  errorMessage,
  initials,
  shortTime,
  statusLabel,
  titleCase,
  ticketReference,
} from './components';
import { NewMember, NewTicket } from './forms';
import { Members, Activity } from './Team';
import { TicketDetail } from './TicketDetail';

type View = 'dashboard' | 'tickets' | 'mine' | 'overdue' | 'members' | 'activity';
interface TicketList {
  items: Ticket[];
  total: number;
  pages: number;
  page: number;
}

const PAGE_SIZE = 8;

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [starting, setStarting] = useState(true);
  const [startupError, setStartupError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const expire = useCallback(() => setSession(null), []);
  useEffect(() => {
    const controller = new AbortController();
    setStarting(true);
    setStartupError('');
    api<Session>('/auth/me', 'GET', undefined, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setSession(value);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) setSession(null);
        else setStartupError(errorMessage(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setStarting(false);
      });
    return () => controller.abort();
  }, [attempt]);
  if (starting)
    return (
      <div className="boot">
        <Logo />
        <LoaderCircle className="spin" />
      </div>
    );
  if (startupError)
    return (
      <main className="connection-error">
        <Logo />
        <h1>Unable to connect</h1>
        <p role="alert">{startupError}</p>
        <button className="button primary" onClick={() => setAttempt((value) => value + 1)}>
          Try again
        </button>
      </main>
    );
  if (!session) return <Auth onLogin={setSession} />;
  return (
    <Workspace
      key={`${session.organization.id}:${session.user.id}:${session.user.role}`}
      session={session}
      setSession={setSession}
      expire={expire}
    />
  );
}

function Workspace({
  session,
  setSession,
  expire,
}: {
  session: Session;
  setSession: (value: Session) => void;
  expire: () => void;
}) {
  const [view, setView] = useState<View>('dashboard');
  const [members, setMembers] = useState<User[]>([]);
  const [assignees, setAssignees] = useState<Assignee[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [activity, setActivity] = useState<DeskEvent[]>([]);
  const [alerts, setAlerts] = useState<Notification[]>([]);
  const [list, setList] = useState<TicketList>({ items: [], total: 0, pages: 0, page: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [epoch, setEpoch] = useState(0);
  const [live, setLive] = useState(false);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [assignee, setAssignee] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [modal, setModal] = useState<'ticket' | 'member' | null>(null);
  const [toast, setToast] = useState('');
  const [notifications, setNotifications] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const refresh = useCallback(() => setEpoch((value) => value + 1), []);
  const closeModal = useCallback(() => setModal(null), []);
  const closeDetail = useCallback(() => setSelectedId(null), []);
  const userId = session.user.id;
  const orgId = session.user.orgId;
  const userRole = session.user.role;
  const settings = { slaSeconds: stats?.responseTargetSeconds ?? 60 };
  const roleRef = useRef(userRole);
  useEffect(() => {
    roleRef.current = userRole;
    setModal(null);
    if (userRole !== 'admin') setView((current) => (current === 'members' ? 'tickets' : current));
  }, [userRole]);
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search);
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 5500);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const controller = new AbortController();
    let events: EventSource | undefined;
    let timer: number | undefined;
    let retryTimer: number | undefined;
    const scheduleRefresh = () => {
      if (timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        refresh();
      }, 150);
    };
    const seen = new Set<string>();
    const connect = () =>
      api<EventSnapshot>('/events/recent', 'GET', undefined, controller.signal)
        .then((snapshot) => {
          if (controller.signal.aborted) return;
          setActivity(snapshot.events);
          setAlerts(snapshot.notifications);
          snapshot.events.forEach((event) => seen.add(event.id));
          events = new EventSource(
            `/api/events/stream?after=${encodeURIComponent(snapshot.cursor)}`,
            { withCredentials: true },
          );
          events.addEventListener('ready', () => {
            if (!controller.signal.aborted) {
              setLive(true);
              scheduleRefresh();
            }
          });
          const onEvent = (message: Event) => {
            if (controller.signal.aborted) return;
            let event: DeskEvent;
            try {
              event = JSON.parse((message as MessageEvent).data) as DeskEvent;
            } catch {
              scheduleRefresh();
              return;
            }
            if (event.orgId !== orgId || seen.has(event.id)) return;
            seen.add(event.id);
            if (event.type === 'ticket.access_changed') {
              setSelectedId(null);
              setActivity([]);
              setAlerts([]);
              setToast('Your ticket assignments changed. The inbox has been refreshed.');
              scheduleRefresh();
              return;
            }
            if (seen.size > 500) seen.delete(seen.values().next().value!);
            setActivity((previous) =>
              [event, ...previous.filter((item) => item.id !== event.id)].slice(0, 50),
            );
            if (event.type === 'ticket.overdue')
              setToast('A ticket missed its first-response target. View SLA alerts for details.');
            if (event.type === 'members.changed') {
              api<Session>('/auth/me', 'GET', undefined, controller.signal)
                .then((value) => {
                  if (!controller.signal.aborted) setSession(value);
                })
                .catch((error) => {
                  if (
                    !controller.signal.aborted &&
                    error instanceof ApiError &&
                    error.status === 401
                  )
                    expire();
                });
            }
            scheduleRefresh();
          };
          for (const type of [
            'ticket.created',
            'ticket.updated',
            'ticket.access_changed',
            'ticket.overdue',
            'comment.created',
            'members.changed',
          ])
            events.addEventListener(type, onEvent);
          events.addEventListener('session.expired', () => {
            events?.close();
            if (!controller.signal.aborted) expire();
          });
          events.onerror = () => {
            if (!controller.signal.aborted) setLive(false);
          };
        })
        .catch((error) => {
          if (controller.signal.aborted) return;
          if (error instanceof ApiError && error.status === 401) expire();
          else {
            setError(errorMessage(error));
            retryTimer = window.setTimeout(connect, 3000);
          }
        });
    void connect();
    const onFocus = () => {
      api<Session>('/auth/me', 'GET', undefined, controller.signal)
        .then((current) => {
          if (!controller.signal.aborted) {
            setSession(current);
            refresh();
          }
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted && error instanceof ApiError && error.status === 401)
            expire();
        });
    };
    window.addEventListener('focus', onFocus);
    return () => {
      controller.abort();
      events?.close();
      if (timer !== undefined) window.clearTimeout(timer);
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      window.removeEventListener('focus', onFocus);
    };
  }, [userId, orgId, refresh, expire, setSession]);

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    Promise.all([
      api<{ assignees: Assignee[] }>('/tickets/assignees', 'GET', undefined, signal),
      api<Stats>('/tickets/stats', 'GET', undefined, signal),
      api<EventSnapshot>('/events/recent', 'GET', undefined, signal),
      userRole === 'admin'
        ? api<{ members: User[] }>('/members', 'GET', undefined, signal)
        : Promise.resolve({ members: [] as User[] }),
      api<Session>('/auth/me', 'GET', undefined, signal),
    ])
      .then(([options, counts, recent, team, current]) => {
        if (signal.aborted) return;
        if (current.user.id !== userId || current.user.orgId !== orgId) {
          setSession(current);
          return;
        }
        if (current.user.role !== userRole) setSession(current);
        setAssignees(options.assignees);
        setStats(counts);
        setActivity(recent.events);
        setAlerts(recent.notifications);
        setMembers(team.members);
      })
      .catch(async (error) => {
        if (signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) expire();
        else if (error instanceof ApiError && error.status === 403 && roleRef.current === 'admin') {
          try {
            const current = await api<Session>('/auth/me', 'GET', undefined, signal);
            if (!signal.aborted) setSession(current);
          } catch {
            if (!signal.aborted) expire();
          }
        } else setError(errorMessage(error));
      });
    return () => controller.abort();
  }, [userId, orgId, userRole, epoch, expire, setSession]);

  useEffect(() => {
    if (view === 'members' || view === 'activity') return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
    if (status) params.set('status', status);
    if (priority) params.set('priority', priority);
    if (assignee) params.set('assignee', assignee);
    if (query) params.set('search', query);
    if (view === 'mine' || (view === 'dashboard' && userRole === 'agent'))
      params.set('assignee', userId);
    if (view === 'overdue') params.set('overdue', 'true');
    api<{ tickets: Ticket[]; pagination: Pagination }>(
      `/tickets?${params}`,
      'GET',
      undefined,
      controller.signal,
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        if (data.tickets.some((ticket) => ticket.orgId !== orgId)) {
          setList({ items: [], total: 0, pages: 0, page: 1 });
          setError('Your workspace changed. Refresh to load the current workspace.');
          return;
        }
        const lastPage = Math.max(1, data.pagination.totalPages);
        if (page > lastPage) setPage(lastPage);
        else
          setList({
            items: data.tickets,
            total: data.pagination.total,
            pages: data.pagination.totalPages,
            page: data.pagination.page,
          });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) expire();
        else {
          setError(errorMessage(error));
          setList({ items: [], total: 0, pages: 0, page });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [userId, orgId, userRole, epoch, page, status, priority, assignee, query, view, expire]);

  function navigate(next: View) {
    setView(next);
    setPage(1);
    setStatus('');
    setPriority('');
    setAssignee('');
    setSearch('');
    setQuery('');
    setSelectedId(null);
    setMobileMenu(false);
    setError('');
  }
  async function logout() {
    try {
      await api('/auth/logout', 'POST');
      expire();
    } catch (error) {
      setToast(errorMessage(error));
    }
  }
  const { user, organization } = session;
  const title =
    view === 'dashboard'
      ? `${titleCase(user.role)} dashboard`
      : view === 'mine'
        ? 'Assigned to me'
        : view === 'overdue'
          ? 'SLA breaches'
          : view === 'members'
            ? 'Team members'
            : view === 'activity'
              ? 'Workspace activity'
              : user.role === 'agent'
                ? 'My assigned tickets'
                : 'All tickets';
  const writers = assignees;
  const filters = Boolean(status || priority || assignee || search);
  return (
    <div className="app-layout">
      <aside className={`sidebar ${mobileMenu ? 'mobile-open' : ''}`}>
        <Logo />
        <div className="workspace">
          <span className="workspace-mark">{initials(organization.name)}</span>
          <div>
            <strong>{organization.name}</strong>
            <span>{organization.emailDomain || user.email.split('@')[1]}</span>
          </div>
          <ShieldCheck size={16} />
        </div>
        <span className="nav-label">WORKSPACE</span>
        <nav>
          <button
            className={view === 'dashboard' ? 'active' : ''}
            onClick={() => navigate('dashboard')}
          >
            <LayoutGrid size={18} />
            Dashboard
          </button>
          <button
            className={view === 'tickets' ? 'active' : ''}
            onClick={() => navigate('tickets')}
          >
            <Inbox size={18} />
            {user.role === 'agent' ? 'My assigned tickets' : 'All tickets'}
            <span>{stats?.total ?? '–'}</span>
          </button>
          {user.role !== 'viewer' && (
            <button className={view === 'mine' ? 'active' : ''} onClick={() => navigate('mine')}>
              <TicketIcon size={18} />
              Assigned to me<span>{stats?.mine ?? '–'}</span>
            </button>
          )}
          <button
            className={view === 'overdue' ? 'active' : ''}
            onClick={() => navigate('overdue')}
          >
            <Clock3 size={18} />
            SLA breaches
            {Boolean(stats?.overdue) && <span className="nav-alert">{stats?.overdue}</span>}
          </button>
          <button
            className={view === 'activity' ? 'active' : ''}
            onClick={() => navigate('activity')}
          >
            <LayoutGrid size={18} />
            Activity
          </button>
          {user.role === 'admin' && (
            <>
              <span className="nav-label team-label">ORGANIZATION</span>
              <button
                className={view === 'members' ? 'active' : ''}
                onClick={() => navigate('members')}
              >
                <Users size={18} />
                Team members<span>{members.length}</span>
              </button>
            </>
          )}
        </nav>
        <div className="sidebar-bottom">
          <div className="calm-card">
            <span className="sun-icon">
              <Sparkles size={20} />
            </span>
            <strong>A little clarity goes a long way.</strong>
            <p>Every ticket is a chance to make someone’s day.</p>
            <span className="calm-card-rule" />
          </div>
          <div className="sidebar-health">
            <Clock3 size={14} />
            Response target<span>{settings.slaSeconds}s</span>
          </div>
          <div className="profile">
            <Avatar name={user.name} />
            <div>
              <strong>{user.name}</strong>
              <span>{titleCase(user.role)}</span>
            </div>
            <button onClick={logout} className="icon-button" aria-label="Log out" title="Log out">
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </aside>
      {mobileMenu && (
        <button
          className="sidebar-overlay"
          aria-label="Close navigation"
          onClick={() => setMobileMenu(false)}
        />
      )}
      <main className="main">
        <header className="topbar">
          <div className="breadcrumbs">
            <button
              className="mobile-menu icon-button"
              onClick={() => setMobileMenu(!mobileMenu)}
              aria-label="Toggle navigation"
            >
              <Ellipsis />
            </button>
            <span>Workspace</span>
            <ChevronRight size={13} />
            <strong>{title}</strong>
          </div>
          <div className="topbar-actions">
            <span className="live-state">
              <span className={`live-dot ${live ? '' : 'offline'}`} />
              {live ? 'Live updates on' : 'Reconnecting'}
            </span>
            <span className="topbar-divider" />
            <button
              className="icon-button notifications-button"
              aria-label="Show notifications"
              onClick={() => setNotifications(!notifications)}
            >
              <Bell size={18} />
              {Boolean(stats?.overdue) && <span />}
            </button>
            <Avatar name={user.name} small />
          </div>
          {notifications && (
            <div className="notification-panel">
              <header>
                <strong>Notifications</strong>
                <button
                  className="icon-button"
                  onClick={() => setNotifications(false)}
                  aria-label="Close notifications"
                >
                  <X size={15} />
                </button>
              </header>
              {alerts.length ? (
                alerts.slice(0, 8).map((alert) => (
                  <button
                    key={alert.id}
                    onClick={() => {
                      setSelectedId(alert.ticketId);
                      setNotifications(false);
                    }}
                  >
                    <TriangleAlert size={17} />
                    <span>
                      <strong>Response target missed · #{ticketReference(alert.ticketId)}</strong>
                      <small>{alert.title}</small>
                    </span>
                  </button>
                ))
              ) : (
                <p>No SLA alerts yet. Missed response targets will appear here.</p>
              )}
            </div>
          )}
        </header>
        <div className="content">
          {error && (view === 'members' || view === 'activity') && (
            <div className="form-error" role="alert">
              {error}
              <button className="text-button" onClick={refresh}>
                Try again
              </button>
            </div>
          )}
          <div className="page-heading">
            <div>
              <span className="section-kicker">YOUR SUPPORT, IN SYNC</span>
              <h1>
                {title}
                <span className="heading-dot">.</span>
              </h1>
              <p>
                {view === 'dashboard'
                  ? user.role === 'admin'
                    ? `${user.name}, manage your team and every workspace ticket.`
                    : user.role === 'agent'
                      ? `${user.name}, only tickets assigned to you appear here. Work on your assigned tickets; an Admin manages assignments.`
                      : `${user.name}, create requests and follow every company ticket and its status. An Admin assigns the work.`
                  : view === 'members'
                    ? 'Good support starts with a great team. Manage yours here.'
                    : view === 'activity'
                      ? 'A shared timeline of the work happening in your workspace.'
                      : view === 'overdue'
                        ? 'Conversations that missed their first-response target.'
                        : view === 'mine'
                          ? 'Your conversations, all in one place.'
                          : 'A clear view of every conversation. A better day for your team.'}
              </p>
            </div>
            {view === 'members' && user.role === 'admin' ? (
              <button className="button primary" onClick={() => setModal('member')}>
                <Plus size={17} />
                Add member
              </button>
            ) : (
              view !== 'activity' &&
              view !== 'members' &&
              user.role !== 'agent' && (
                <button className="button primary" onClick={() => setModal('ticket')}>
                  <Plus size={17} />
                  New ticket
                </button>
              )
            )}
          </div>
          {view !== 'members' && view !== 'activity' && (
            <>
              <div className="stats-grid">
                {[
                  {
                    label:
                      view === 'dashboard' && user.role === 'agent'
                        ? 'Assigned to you'
                        : 'Total tickets',
                    value:
                      view === 'dashboard' && user.role === 'agent' ? stats?.mine : stats?.total,
                    icon: TicketIcon,
                    color: 'green',
                    hint: 'Every conversation counts',
                    click: () => {
                      navigate(view === 'dashboard' && user.role === 'agent' ? 'mine' : 'tickets');
                    },
                  },
                  {
                    label: user.role === 'agent' ? 'Assigned open' : 'Open',
                    value: stats?.open,
                    icon: Inbox,
                    color: 'blue',
                    hint: 'Ready for a helping hand',
                    click: () => {
                      navigate('tickets');
                      setStatus('open');
                    },
                  },
                  {
                    label: user.role === 'agent' ? 'Assigned in progress' : 'In progress',
                    value: stats?.in_progress,
                    icon: Clock3,
                    color: 'amber',
                    hint: 'Good things in motion',
                    click: () => {
                      navigate('tickets');
                      setStatus('in_progress');
                    },
                  },
                  {
                    label: user.role === 'agent' ? 'Assigned resolved' : 'Resolved',
                    value: stats?.resolved,
                    icon: CheckCheck,
                    color: 'mint',
                    hint: 'Little wins, happy customers',
                    click: () => {
                      navigate('tickets');
                      setStatus('resolved');
                    },
                  },
                ].map((card) => (
                  <button className="stat-card" key={card.label} onClick={card.click}>
                    <div>
                      <span>{card.label}</span>
                      <span className={`stat-icon ${card.color}`}>
                        <card.icon size={17} />
                      </span>
                    </div>
                    <strong>{card.value ?? '–'}</strong>
                    <p>{card.hint}</p>
                  </button>
                ))}
              </div>
              {Boolean(stats?.overdue) && (
                <button className="sla-banner" onClick={() => navigate('overdue')}>
                  <TriangleAlert size={18} />
                  <span>
                    <strong>
                      {stats?.overdue} ticket{stats?.overdue === 1 ? '' : 's'} missed the response
                      target.
                    </strong>{' '}
                    Review your team's SLA breaches.
                  </span>
                </button>
              )}
              <section className="ticket-section">
                <div className="ticket-section-title">
                  <h2>
                    {view === 'dashboard' && user.role === 'agent'
                      ? 'Your assigned tickets'
                      : 'Ticket inbox'}{' '}
                    <span>{list.total}</span>
                  </h2>
                  <span>
                    <span className={`live-dot ${live ? '' : 'offline'}`} />
                    Synced with your team
                  </span>
                </div>
                <div className="filterbar">
                  <label className="search-box">
                    <Search size={17} />
                    <input
                      aria-label="Search tickets"
                      placeholder="Search tickets..."
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                    {search && (
                      <button
                        className="icon-button"
                        onClick={() => setSearch('')}
                        aria-label="Clear search"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </label>
                  <div className="filter-selects">
                    <span className="filter-icon">
                      <SlidersHorizontal size={16} />
                    </span>
                    <select
                      aria-label="Filter by status"
                      value={status}
                      onChange={(e) => {
                        setStatus(e.target.value);
                        setPage(1);
                      }}
                    >
                      <option value="">All statuses</option>
                      {statuses.map((s) => (
                        <option value={s} key={s}>
                          {statusLabel[s]}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Filter by priority"
                      value={priority}
                      onChange={(e) => {
                        setPriority(e.target.value);
                        setPage(1);
                      }}
                    >
                      <option value="">All priorities</option>
                      {priorities.map((p) => (
                        <option key={p} value={p}>
                          {titleCase(p)}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Filter by assignee"
                      value={assignee}
                      onChange={(e) => {
                        setAssignee(e.target.value);
                        setPage(1);
                      }}
                      disabled={view === 'mine' || (view === 'dashboard' && user.role === 'agent')}
                    >
                      <option value="">All assignees</option>
                      <option value="unassigned">Unassigned</option>
                      {writers.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                    {filters && (
                      <button
                        className="clear-filters"
                        onClick={() => {
                          setStatus('');
                          setPriority('');
                          setAssignee('');
                          setSearch('');
                          setPage(1);
                        }}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
                {error ? (
                  <div className="error-state" role="alert">
                    {error}
                    <button className="button secondary" onClick={refresh}>
                      Try again
                    </button>
                  </div>
                ) : loading && !list.items.length ? (
                  <div className="loading-state">
                    <LoaderCircle className="spin" />
                    Loading conversations…
                  </div>
                ) : list.items.length === 0 ? (
                  <Empty
                    title={
                      filters ? 'No tickets match your filters.' : 'A clear desk. A fresh start.'
                    }
                  >
                    {filters
                      ? 'Try adjusting your search or clearing a filter.'
                      : view === 'overdue'
                        ? 'All conversations are within their response window.'
                        : 'Your next conversation starts with a new ticket.'}
                  </Empty>
                ) : (
                  <div className="table-scroll">
                    <table className="ticket-table">
                      <thead>
                        <tr>
                          <th className="ticket-number">ID</th>
                          <th>Ticket subject</th>
                          <th>Status</th>
                          <th>Priority</th>
                          <th>Assignee</th>
                          <th>Updated</th>
                        </tr>
                      </thead>
                      <tbody>
                        {list.items.map((ticket) => (
                          <tr
                            key={ticket.id}
                            className={ticket.overdue ? 'overdue-row' : undefined}
                            onClick={() => setSelectedId(ticket.id)}
                          >
                            <td className="ticket-number">#{ticketReference(ticket.id)}</td>
                            <td className="subject-cell">
                              <button
                                className="ticket-title"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedId(ticket.id);
                                }}
                              >
                                {ticket.title}
                              </button>
                              <span>
                                {ticket.description}
                                <span className="comment-count">
                                  <MessageSquare size={12} />
                                  {ticket.commentCount}
                                </span>
                              </span>
                              {Boolean(ticket.overdue) && (
                                <small className="overdue-label">
                                  <Clock3 size={11} />
                                  Overdue · response target missed
                                </small>
                              )}
                            </td>
                            <td>
                              <Badge status={ticket.status} />
                            </td>
                            <td>
                              <PriorityTag value={ticket.priority} />
                            </td>
                            <td>
                              {ticket.assigneeName ? (
                                <span className="assignee">
                                  <Avatar name={ticket.assigneeName} small />
                                  {ticket.assigneeName.split(' ')[0]}
                                </span>
                              ) : (
                                <span className="unassigned">Unassigned</span>
                              )}
                            </td>
                            <td className="time-cell">{shortTime(ticket.updatedAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <footer className="table-footer">
                  <span>
                    Showing {list.total ? Math.min((page - 1) * PAGE_SIZE + 1, list.total) : 0}–
                    {Math.min(page * PAGE_SIZE, list.total)} of {list.total} tickets
                  </span>
                  <div>
                    <button
                      className="button secondary page-button"
                      aria-label="Previous page"
                      onClick={() => setPage((p) => p - 1)}
                      disabled={page <= 1}
                    >
                      Previous
                    </button>
                    <span className="current-page">{page}</span>
                    <span className="page-of">of {Math.max(1, list.pages)}</span>
                    <button
                      className="button secondary page-button"
                      aria-label="Next page"
                      onClick={() => setPage((p) => p + 1)}
                      disabled={page >= list.pages}
                    >
                      Next
                    </button>
                  </div>
                </footer>
              </section>
              <div className="inbox-footnote">
                <span>
                  <ShieldCheck size={14} />
                  Only your organization can see these conversations.
                </span>
                <span>
                  <LifeBuoy size={14} />A little care makes all the difference.
                </span>
              </div>
              {user.role === 'viewer' && (
                <div className="role-note">
                  <CircleHelp size={16} />
                  You can create requests and track all company tickets and conversations. An Admin
                  assigns tickets; existing-ticket changes and replies are read-only for Viewers.
                </div>
              )}
            </>
          )}
          {view === 'members' &&
            (user.role === 'admin' ? (
              <Members members={members} user={user} refresh={refresh} notify={setToast} />
            ) : (
              <Empty title="Admin access required">
                Your role changed. Only admins can manage team members.
              </Empty>
            ))}
          {view === 'activity' && <Activity events={activity} openTicket={setSelectedId} />}
          <footer className="main-footer">
            <span>
              SliqDesk<span> / </span>A calmer way to care.
            </span>
            <span>
              Made for your team <span className="footer-flower">✳</span>
            </span>
          </footer>
        </div>
      </main>
      {selectedId && (
        <TicketDetail
          key={selectedId}
          id={selectedId}
          user={user}
          members={writers}
          epoch={epoch}
          slaSeconds={settings.slaSeconds}
          close={closeDetail}
          refresh={refresh}
          notify={setToast}
        />
      )}
      {modal === 'ticket' && user.role !== 'agent' && (
        <NewTicket
          allowAssignment={user.role === 'admin'}
          close={closeModal}
          members={writers}
          done={(id) => {
            closeModal();
            refresh();
            setSelectedId(id);
            setToast('Your ticket is ready. Let’s take care of it.');
          }}
        />
      )}
      {modal === 'member' && user.role === 'admin' && (
        <NewMember
          organizationDomain={organization.emailDomain || user.email.split('@')[1] || ''}
          close={closeModal}
          done={() => {
            closeModal();
            refresh();
            setToast('Your new teammate is ready to sign in.');
          }}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          <Check size={17} />
          <span>{toast}</span>
          <button
            className="icon-button"
            onClick={() => setToast('')}
            aria-label="Dismiss notification"
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
