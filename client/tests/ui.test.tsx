import './helpers/dom';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react/pure';
import App from '../src/App';
import { Auth } from '../src/Auth';
import { NewMember, NewTicket } from '../src/forms';
import { Members } from '../src/Team';
import { TicketDetail } from '../src/TicketDetail';
import { TestEventSource } from './helpers/dom';
import { admin, agent, fixture, sample, viewer } from './helpers/fixture';
import type { User } from '../src/types';

const originalFetch = globalThis.fetch;
afterEach(() => {
  cleanup();
  TestEventSource.instances.forEach((source) => source.close());
  TestEventSource.instances = [];
  globalThis.fetch = originalFetch;
});
const noop = () => {};
const input = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
async function detail(user: User = admin, overrides: Partial<typeof sample> = {}) {
  const state = fixture(user);
  state.tickets[0] = { ...sample, ...overrides };
  let refreshes = 0;
  const props = {
    id: sample.id,
    user,
    members: [admin, agent],
    epoch: 0,
    slaSeconds: 60,
    close: noop,
    refresh: () => refreshes++,
    notify: noop,
  };
  const ui = render(<TicketDetail {...props} />);
  await screen.findByRole('heading', { name: sample.title });
  return { state, props, ui, refreshes: () => refreshes };
}

test('signup creates a workspace, then explicitly logs in with the same credentials', async () => {
  const state = fixture();
  let loggedIn = false;
  render(
    <Auth
      onLogin={() => {
        loggedIn = true;
      }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Create a workspace' }));
  input('Your name', 'Sandeep Kumar');
  input('Organization name', 'Sandeep Workspace');
  input('Email address', 'sandeep@example.test');
  input('Password', 'SliqDesk123!');
  fireEvent.click(screen.getByRole('button', { name: 'Create workspace' }));
  await waitFor(() => assert.equal(loggedIn, true));
  assert.deepEqual(
    state.requests.map((r) => r.path),
    ['/auth/signup', '/auth/login'],
  );
  assert.deepEqual(state.requests[0].body, {
    name: 'Sandeep Kumar',
    organizationName: 'Sandeep Workspace',
    email: 'sandeep@example.test',
    password: 'SliqDesk123!',
  });
});

test('ticket form submits priority and assignment without a client-supplied organization', async () => {
  const state = fixture();
  let created = '';
  render(
    <NewTicket
      members={[admin, agent]}
      close={noop}
      done={(id) => {
        created = id;
      }}
    />,
  );
  input('Ticket subject', 'Investigate checkout');
  input('Description', 'A discount fails for the customer.');
  input('Priority', 'urgent');
  input('Assign to', agent.id);
  fireEvent.click(screen.getByRole('button', { name: 'Create ticket' }));
  await waitFor(() => assert.equal(created, sample.id));
  assert.deepEqual(state.requests[0].body, {
    title: 'Investigate checkout',
    description: 'A discount fails for the customer.',
    priority: 'urgent',
    assigneeId: agent.id,
  });
});

test('member form, role change and removal use their documented endpoints; last Admin is protected', async () => {
  const state = fixture();
  let added = false;
  const ui = render(
    <NewMember
      organizationDomain="acme.test"
      close={noop}
      done={() => {
        added = true;
      }}
    />,
  );
  input('Full name', 'New Teammate');
  input('Username', 'new');
  input('Role', 'viewer');
  input('Initial password', 'SliqDesk123!');
  fireEvent.click(screen.getByRole('button', { name: 'Add member' }));
  await waitFor(() => assert.equal(added, true));
  assert.equal(state.requests[0].path, '/members');
  assert.equal(state.requests[0].body.role, 'viewer');
  ui.unmount();
  let refreshed = 0;
  render(
    <Members members={state.members} user={admin} refresh={() => refreshed++} notify={noop} />,
  );
  assert.equal(
    (screen.getByLabelText(`Role for ${admin.name}`) as HTMLSelectElement).disabled,
    true,
  );
  assert.equal(
    (screen.getByRole('button', { name: `Remove ${admin.name}` }) as HTMLButtonElement).disabled,
    true,
  );
  input(`Role for ${agent.name}`, 'viewer');
  await waitFor(() => assert.equal(refreshed, 1));
  assert.equal(state.requests.at(-1)?.path, `/members/${agent.id}/role`);
  fireEvent.click(screen.getByRole('button', { name: `Remove ${viewer.name}` }));
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove member' }),
  );
  await waitFor(() => assert.equal(refreshed, 2));
  assert.equal(state.requests.at(-1)?.method, 'DELETE');
  assert.equal(state.requests.at(-1)?.path, `/members/${viewer.id}`);
});

test('Viewer can create requests but existing-ticket fields and comments stay read-only', async () => {
  fixture(viewer);
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: sample.title }));
  await screen.findByRole('heading', { name: sample.title });
  for (const label of ['Status', 'Priority', 'Assignee'])
    assert.equal((screen.getByLabelText(label) as HTMLSelectElement).disabled, true);
  assert.ok(screen.getByRole('button', { name: 'New ticket' }));
  assert.equal(screen.queryByRole('button', { name: /Team members/ }), null);
  assert.equal(screen.queryByLabelText('Keep the conversation going'), null);
});

test('Agent cannot open another teammate’s ticket in the details UI', async () => {
  const state = fixture(agent);
  state.tickets[0] = { ...sample, assigneeId: admin.id };
  render(
    <TicketDetail
      id={sample.id}
      user={agent}
      members={[admin, agent]}
      epoch={0}
      slaSeconds={60}
      close={noop}
      refresh={noop}
      notify={noop}
    />,
  );
  await screen.findByRole('button', { name: 'Retry ticket' });
  assert.equal(screen.queryByRole('heading', { name: sample.title }), null);
  assert.equal(screen.queryByLabelText('Keep the conversation going'), null);
});

test('Agent can update an assigned ticket and sends its optimistic concurrency version', async () => {
  const { state, refreshes } = await detail(agent, {
    assigneeId: agent.id,
    assigneeName: agent.name,
  });
  input('Status', 'in_progress');
  input('Priority', 'urgent');
  input('Assignee', agent.id);
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => assert.equal(refreshes(), 1));
  const saved = state.requests.find((r) => r.method === 'PATCH');
  assert.deepEqual(saved?.body, {
    status: 'in_progress',
    priority: 'urgent',
    assigneeId: agent.id,
    expectedUpdatedAt: sample.updatedAt,
  });
});

test('closed ticket is immutable in the Admin UI and offers no comment form', async () => {
  await detail(admin, { status: 'closed' });
  for (const label of ['Status', 'Priority', 'Assignee'])
    assert.equal((screen.getByLabelText(label) as HTMLSelectElement).disabled, true);
  assert.ok(screen.getByText('This conversation is closed and cannot be changed.'));
  assert.equal(screen.queryByLabelText('Keep the conversation going'), null);
});

test('detail posts a comment and refreshes the conversation', async () => {
  const { state, props, ui, refreshes } = await detail();
  input('Keep the conversation going', 'I am investigating the checkout issue.');
  fireEvent.click(screen.getByRole('button', { name: 'Add comment' }));
  await waitFor(() => assert.equal(refreshes(), 1));
  assert.deepEqual(state.requests.find((r) => r.method === 'POST')?.body, {
    body: 'I am investigating the checkout issue.',
  });
  ui.rerender(<TicketDetail {...props} epoch={1} />);
  assert.ok(await screen.findByText('I am investigating the checkout issue.'));
});

test('a stale edit requires reloading instead of overwriting another user’s changes', async () => {
  const { state } = await detail();
  state.stale = true;
  input('Priority', 'urgent');
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await screen.findByRole('button', { name: 'Reload latest version' });
  assert.equal(
    (screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled,
    true,
  );
});

test('list sends all filters, debounced search and pagination to the backend', async () => {
  const state = fixture();
  state.total = 9;
  render(<App />);
  await screen.findByRole('button', { name: sample.title });
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  await waitFor(() => assert.ok(state.requests.some((r) => r.path.includes('page=2'))));
  input('Filter by status', 'open');
  input('Filter by priority', 'high');
  input('Filter by assignee', 'unassigned');
  input('Search tickets', 'discount');
  await waitFor(() => {
    const request = state.requests.filter((r) => r.path.startsWith('/tickets?')).at(-1);
    const params = new URL(`http://test${request?.path}`).searchParams;
    assert.equal(params.get('status'), 'open');
    assert.equal(params.get('priority'), 'high');
    assert.equal(params.get('assignee'), 'unassigned');
    assert.equal(params.get('search'), 'discount');
    assert.equal(params.get('page'), '1');
  });
});

test('an organization event refreshes the list, open detail and persisted SLA notifications', async () => {
  const state = fixture();
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: sample.title }));
  await screen.findByRole('heading', { name: sample.title });
  await waitFor(() => assert.ok(TestEventSource.instances.length));
  state.comments = [
    {
      id: 'live-comment',
      ticketId: sample.id,
      orgId: admin.orgId,
      authorId: agent.id,
      authorName: agent.name,
      authorRole: 'agent',
      body: 'A reply from the other session.',
      createdAt: new Date().toISOString(),
    },
  ];
  state.tickets[0] = { ...sample, priority: 'urgent', overdue: true };
  state.recent.notifications = [
    {
      id: '52',
      ticketId: sample.id,
      title: sample.title,
      priority: 'urgent',
      createdAt: new Date().toISOString(),
    },
  ];
  await act(async () =>
    TestEventSource.instances.at(-1)?.emit('ticket.overdue', {
      id: '52',
      orgId: admin.orgId,
      type: 'ticket.overdue',
      payload: { ticketId: sample.id },
      createdAt: new Date().toISOString(),
    }),
  );
  assert.ok(await screen.findByText('A reply from the other session.'));
  await waitFor(() =>
    assert.equal((screen.getByLabelText('Priority') as HTMLSelectElement).value, 'urgent'),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Close ticket details' }));
  fireEvent.click(screen.getByRole('button', { name: 'Show notifications' }));
  assert.ok(await screen.findByRole('button', { name: /Response target missed/ }));
});

test('a focus recheck switches workspaces without retaining the previous tenant’s rows', async () => {
  const state = fixture();
  render(<App />);
  await screen.findByRole('button', { name: sample.title });
  state.session = {
    organization: { id: 'orbit-org', name: 'Orbit Labs' },
    user: { ...viewer, id: 'orbit-viewer', orgId: 'orbit-org' },
  };
  state.tickets = [{ ...sample, orgId: 'orbit-org', title: 'Orbit support request' }];
  await act(async () => window.dispatchEvent(new Event('focus')));
  assert.ok(await screen.findByRole('button', { name: 'Orbit support request' }));
  assert.equal(screen.queryByRole('button', { name: sample.title }), null);
  assert.ok(screen.getByRole('button', { name: 'New ticket' }));
});

test('startup connection errors offer a working retry and do not masquerade as logout', async () => {
  const state = fixture();
  state.failStartup = true;
  render(<App />);
  assert.ok(await screen.findByRole('heading', { name: 'Unable to connect' }));
  state.failStartup = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  assert.ok(await screen.findByRole('button', { name: sample.title }));
});
