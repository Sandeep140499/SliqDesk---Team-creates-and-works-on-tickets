import './helpers/dom';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react/pure';
import App from '../src/App';
import { TicketDetail } from '../src/TicketDetail';
import { TestEventSource } from './helpers/dom';
import { admin, agent, fixture, sample, viewer } from './helpers/fixture';

const originalFetch = globalThis.fetch;
afterEach(() => {
  cleanup();
  TestEventSource.instances.forEach((source) => source.close());
  TestEventSource.instances = [];
  globalThis.fetch = originalFetch;
});
const noop = () => {};

test('an assignee can resolve a ticket and its status control immediately locks afterward', async () => {
  fixture(agent).tickets[0] = { ...sample, assigneeId: agent.id, assigneeName: agent.name };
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
  await screen.findByRole('heading', { name: sample.title });
  fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'resolved' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() =>
    assert.equal((screen.getByLabelText('Status') as HTMLSelectElement).disabled, true),
  );
  assert.ok(screen.getByText('Only an Admin can reopen or close a resolved ticket.'));
  assert.equal((screen.getByLabelText('Priority') as HTMLSelectElement).disabled, false);
});

test('Admin can reopen a resolved ticket through the same details UI', async () => {
  const state = fixture();
  state.tickets[0] = { ...sample, status: 'resolved' };
  render(
    <TicketDetail
      id={sample.id}
      user={admin}
      members={[admin, agent]}
      epoch={0}
      slaSeconds={60}
      close={noop}
      refresh={noop}
      notify={noop}
    />,
  );
  await screen.findByRole('heading', { name: sample.title });
  assert.equal((screen.getByLabelText('Status') as HTMLSelectElement).disabled, false);
  fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'open' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() =>
    assert.equal(state.requests.find((r) => r.method === 'PATCH')?.body.status, 'open'),
  );
});

for (const user of [admin, agent, viewer]) {
  test(`${user.role} inbox highlights overdue rows and retains API ordering`, async () => {
    const state = fixture(user);
    state.tickets = [
      {
        ...sample,
        title: 'Overdue first',
        overdue: true,
        assigneeId: agent.id,
        assigneeName: agent.name,
      },
      {
        ...sample,
        id: 'a3000000-0000-4000-8000-000000000002',
        title: 'Normal second',
        overdue: false,
        assigneeId: agent.id,
        assigneeName: agent.name,
      },
    ];
    state.total = 2;
    render(<App />);
    const overdue = await screen.findByRole('button', { name: 'Overdue first' });
    const rows = screen.getAllByRole('row');
    assert.equal(rows[1], overdue.closest('tr'));
    assert.ok(rows[1].classList.contains('overdue-row'));
    assert.equal(rows[2].classList.contains('overdue-row'), false);
    assert.ok(screen.getByText('Overdue · response target missed'));
  });
}
