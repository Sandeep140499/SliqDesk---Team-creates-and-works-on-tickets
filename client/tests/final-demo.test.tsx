import './helpers/dom';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react/pure';
import App from '../src/App';
import { Auth } from '../src/Auth';
import { NewMember, NewTicket } from '../src/forms';
import { TicketDetail } from '../src/TicketDetail';
import { admin, agent, fixture, sample, viewer } from './helpers/fixture';
import { TestEventSource } from './helpers/dom';
const nativeFetch = globalThis.fetch;
const noop = () => {};
afterEach(() => {
  cleanup();
  TestEventSource.instances.forEach((source) => source.close());
  TestEventSource.instances = [];
  globalThis.fetch = nativeFetch;
});
const input = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
const props = {
  id: sample.id,
  user: admin,
  members: [admin, agent],
  epoch: 0,
  slaSeconds: 60,
  close: noop,
  refresh: noop,
  notify: noop,
};

test('member name suggests a local username and sends no domain or organization from the browser', async () => {
  const state = fixture();
  render(<NewMember organizationDomain="business.co.in" close={noop} done={noop} />);
  input('Full name', 'Rahul Sharma');
  assert.equal((screen.getByLabelText('Username') as HTMLInputElement).value, 'rahul.sharma');
  input('Username', 'rahul');
  input('Full name', 'Rahul Kumar Sharma');
  assert.equal((screen.getByLabelText('Username') as HTMLInputElement).value, 'rahul');
  assert.ok(screen.getByText('rahul@business.co.in'));
  input('Initial password', 'SliqDesk123!');
  fireEvent.click(screen.getByRole('button', { name: 'Add member' }));
  await waitFor(() => assert.equal(state.requests.length, 1));
  assert.deepEqual(state.requests[0].body, {
    name: 'Rahul Kumar Sharma',
    username: 'rahul',
    role: 'agent',
    password: 'SliqDesk123!',
  });
});
test('signup suggests the company from its email domain and retains a manually edited name', () => {
  fixture();
  render(<Auth onLogin={noop} />);
  fireEvent.click(screen.getByRole('button', { name: 'Create a workspace' }));
  input('Email address', 'admin@company.co.in');
  assert.equal(
    (screen.getByLabelText('Organization name') as HTMLInputElement).value,
    'company.co.in',
  );
  input('Organization name', 'Company Workspace');
  input('Email address', 'admin@changed.test');
  assert.equal(
    (screen.getByLabelText('Organization name') as HTMLInputElement).value,
    'Company Workspace',
  );
});
test('Viewer request creation has no assignment control and submits an unassigned ticket', async () => {
  const state = fixture(viewer);
  render(<NewTicket members={[admin, agent]} allowAssignment={false} close={noop} done={noop} />);
  assert.equal(screen.queryByLabelText('Assign to'), null);
  input('Ticket subject', 'Customer payment is failing');
  input('Description', 'Payment fails after confirmation.');
  fireEvent.click(screen.getByRole('button', { name: 'Create ticket' }));
  await waitFor(() => assert.equal(state.requests.length, 1));
  assert.equal(state.requests[0].body.assigneeId, null);
});
test('comment loading failure leaves ticket details visible and offers an independent retry', async () => {
  fixture();
  const fetch = globalThis.fetch;
  let failing = true;
  globalThis.fetch = async (input, init) =>
    String(input).includes('/comments') && failing
      ? Response.json({ error: { code: 'TEMPORARY', message: 'Please retry.' } }, { status: 503 })
      : fetch(input, init);
  render(<TicketDetail {...props} />);
  assert.ok(await screen.findByRole('heading', { name: sample.title }));
  assert.ok(await screen.findByRole('button', { name: 'Retry comments' }));
  assert.equal((screen.getByLabelText('Status') as HTMLSelectElement).value, 'open');
  failing = false;
  fireEvent.click(screen.getByRole('button', { name: 'Retry comments' }));
  await waitFor(() =>
    assert.equal(Boolean(screen.queryByRole('button', { name: 'Retry comments' })), false),
  );
  assert.ok(screen.getByRole('heading', { name: sample.title }));
});
test('ticket loading failure offers a retry without pretending the ticket does not exist', async () => {
  fixture();
  const fetch = globalThis.fetch;
  let failing = true;
  globalThis.fetch = async (input, init) =>
    String(input).endsWith(sample.id) && failing
      ? Response.json(
          { error: { code: 'TEMPORARY', message: 'Ticket service unavailable.' } },
          { status: 503 },
        )
      : fetch(input, init);
  render(<TicketDetail {...props} />);
  await screen.findByRole('button', { name: 'Retry ticket' });
  failing = false;
  fireEvent.click(screen.getByRole('button', { name: 'Retry ticket' }));
  assert.ok(await screen.findByRole('heading', { name: sample.title }));
});
test('losing ticket access discards cached title, description and comment controls', async () => {
  const state = fixture(agent);
  const ui = render(<TicketDetail {...props} user={agent} />);
  await screen.findByRole('heading', { name: sample.title });
  state.tickets[0].assigneeId = admin.id;
  ui.rerender(<TicketDetail {...props} user={agent} epoch={1} />);
  await screen.findByRole('button', { name: 'Retry ticket' });
  assert.equal(screen.queryByRole('heading', { name: sample.title }), null);
  assert.equal(screen.queryByLabelText('Keep the conversation going'), null);
});
test('live reassignment closes the Agent detail and refreshes the assigned inbox', async () => {
  const state = fixture(agent);
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: sample.title }));
  await screen.findByRole('heading', { name: sample.title });
  state.tickets = [];
  state.total = 0;
  await act(async () =>
    TestEventSource.instances[0].emit('ticket.access_changed', {
      id: '700',
      orgId: agent.orgId,
      type: 'ticket.access_changed',
      payload: {},
      ticketTitle: null,
      createdAt: new Date().toISOString(),
    }),
  );
  await waitFor(() => assert.equal(Boolean(screen.queryByRole('dialog')), false));
  assert.ok(
    await screen.findByText('Your ticket assignments changed. The inbox has been refreshed.'),
  );
  await waitFor(() =>
    assert.equal(Boolean(screen.queryByRole('button', { name: sample.title })), false),
  );
});
