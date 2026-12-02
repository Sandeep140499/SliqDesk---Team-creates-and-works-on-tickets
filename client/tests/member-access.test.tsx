import './helpers/dom';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react/pure';
import App from '../src/App';
import { Auth, type Session } from '../src/Auth';
import { Members } from '../src/Team';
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
const input = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

for (const member of [agent, viewer]) {
  test(`${member.role} uses the ordinary login form and its returned server role`, async () => {
    const user = { ...member, email: `${member.role}@sandeep.test` };
    const state = fixture(user);
    let session: Session | undefined;
    render(
      <Auth
        onLogin={(value) => {
          session = value;
        }}
      />,
    );
    assert.equal((screen.getByLabelText('Email address') as HTMLInputElement).value, '');
    assert.equal((screen.getByLabelText('Password') as HTMLInputElement).value, '');
    input('Email address', user.email);
    input('Password', 'SliqDesk123!');
    fireEvent.click(screen.getByRole('button', { name: 'Log in to your workspace' }));
    await waitFor(() => assert.equal(session?.user.role, member.role));
    assert.deepEqual(state.requests[0], {
      path: '/auth/login',
      method: 'POST',
      body: { email: user.email, password: 'SliqDesk123!' },
    });
  });
}

test('login reads password-manager filled DOM values even without React change events', async () => {
  const state = fixture(agent);
  let loggedIn = false;
  render(
    <Auth
      onLogin={() => {
        loggedIn = true;
      }}
    />,
  );
  const email = screen.getByLabelText('Email address') as HTMLInputElement;
  const password = screen.getByLabelText('Password') as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(email, 'agent@sandeep.test');
  setter.call(password, 'SliqDesk123!');
  fireEvent.submit(email.form!);
  await waitFor(() => assert.equal(loggedIn, true));
  assert.deepEqual(state.requests[0].body, {
    email: 'agent@sandeep.test',
    password: 'SliqDesk123!',
  });
});

test('demo selections preserve a member’s credentials until explicit demo fill', () => {
  fixture();
  render(<Auth onLogin={noop} />);
  input('Email address', 'agent@sandeep.test');
  input('Password', 'PersonalPass123!');
  input('Demo organization', 'orbit.test');
  input('Demo role', 'viewer');
  assert.equal(
    (screen.getByLabelText('Email address') as HTMLInputElement).value,
    'agent@sandeep.test',
  );
  assert.equal((screen.getByLabelText('Password') as HTMLInputElement).value, 'PersonalPass123!');
  const details = screen.getByText('Try demo accounts').closest('details')!;
  details.open = true;
  fireEvent.click(screen.getByRole('button', { name: 'Fill demo credentials' }));
  assert.equal(
    (screen.getByLabelText('Email address') as HTMLInputElement).value,
    'viewer@orbit.test',
  );
});

test('Admin dashboard exposes team management', async () => {
  fixture();
  render(<App />);
  assert.ok(await screen.findByRole('heading', { name: /Admin dashboard/ }));
  assert.ok(screen.getByRole('button', { name: /Team members/ }));
});

test('Agent dashboard requests its assigned tickets and can navigate to the full workspace', async () => {
  const state = fixture(agent);
  render(<App />);
  assert.ok(await screen.findByRole('heading', { name: /Agent dashboard/ }));
  await waitFor(() => {
    const path = state.requests.filter((r) => r.path.startsWith('/tickets?')).at(-1)!.path;
    assert.equal(new URL(`http://test${path}`).searchParams.get('assignee'), agent.id);
  });
  assert.equal(screen.queryByRole('button', { name: /Team members/ }), null);
  fireEvent.click(screen.getByRole('button', { name: /All tickets/ }));
  await waitFor(() => {
    const path = state.requests.filter((r) => r.path.startsWith('/tickets?')).at(-1)!.path;
    assert.equal(new URL(`http://test${path}`).searchParams.get('assignee'), null);
  });
});

test('Viewer dashboard has read-only navigation and performs no member requests', async () => {
  const state = fixture(viewer);
  render(<App />);
  assert.ok(await screen.findByRole('heading', { name: /Viewer dashboard/ }));
  assert.equal(screen.queryByRole('button', { name: /Team members/ }), null);
  assert.equal(screen.queryByRole('button', { name: /Assigned to me/ }), null);
  assert.equal(screen.queryByRole('button', { name: 'New ticket' }), null);
  assert.equal(
    state.requests.some((r) => r.path === '/members'),
    false,
  );
});

test('Admin reset form checks confirmation and submits only the new password', async () => {
  const state = fixture();
  let refreshes = 0;
  render(
    <Members members={state.members} user={admin} refresh={() => refreshes++} notify={noop} />,
  );
  assert.equal(
    (screen.getByRole('button', { name: `Reset password for ${admin.name}` }) as HTMLButtonElement)
      .disabled,
    true,
  );
  fireEvent.click(screen.getByRole('button', { name: `Reset password for ${agent.name}` }));
  input('New password', 'FreshDesk456!');
  input('Confirm new password', 'AnotherPass456!');
  fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
  assert.ok(screen.getByRole('alert'));
  assert.equal(state.requests.length, 0);
  input('Confirm new password', 'FreshDesk456!');
  fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
  await waitFor(() => assert.equal(refreshes, 1));
  assert.deepEqual(state.requests[0], {
    path: `/members/${agent.id}/password`,
    method: 'PATCH',
    body: { password: 'FreshDesk456!' },
  });
  assert.equal(screen.queryByRole('dialog'), null);
});

test('an unassigned Agent must save a self-assignment before enabling status changes', async () => {
  const state = fixture(agent);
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
  assert.equal((screen.getByLabelText('Status') as HTMLSelectElement).disabled, true);
  assert.equal((screen.getByLabelText('Assignee') as HTMLSelectElement).disabled, false);
  input('Assignee', agent.id);
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() =>
    assert.equal((screen.getByLabelText('Status') as HTMLSelectElement).disabled, false),
  );
  assert.equal(state.requests.find((r) => r.method === 'PATCH')?.body.status, 'open');
  input('Status', 'in_progress');
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => assert.equal(state.requests.filter((r) => r.method === 'PATCH').length, 2));
  assert.equal(state.requests.filter((r) => r.method === 'PATCH')[1].body.status, 'in_progress');
});
