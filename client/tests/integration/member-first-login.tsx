// Run only against the isolated PostgreSQL-backed API created by the regression harness.
import '../helpers/dom';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react/pure';
import { Auth, type Session } from '../../src/Auth';
import { NewMember } from '../../src/forms';
import { api } from '../../src/api';

const origin = process.env.SLIQ_TEST_ORIGIN;
if (!origin) throw new Error('An isolated test API must be supplied as SLIQ_TEST_ORIGIN.');
const nativeFetch = globalThis.fetch;
let cookie = '';
const requests: string[] = [];
globalThis.fetch = async (input, init) => {
  const headers = new Headers(init?.headers);
  if (cookie) headers.set('Cookie', cookie);
  const url = new URL(String(input), origin);
  requests.push(`${init?.method ?? 'GET'} ${url.pathname}`);
  const response = await nativeFetch(url, { ...init, headers });
  const session = response.headers
    .getSetCookie()
    .find((value) => value.startsWith('sliq_session='));
  if (session) cookie = session.split(';')[0];
  return response;
};
const input = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
async function login(email: string, password: string) {
  let session: Session | undefined;
  render(
    <Auth
      onLogin={(value) => {
        session = value;
      }}
    />,
  );
  input('Email address', email);
  input('Password', password);
  fireEvent.click(screen.getByRole('button', { name: 'Log in to your workspace' }));
  await waitFor(() => assert.ok(session), { timeout: 10_000 });
  cleanup();
  return session!;
}

try {
  for (const role of ['agent', 'viewer'] as const) {
    const owner = await login('admin@acme.test', 'SliqDesk123!');
    assert.equal(owner.user.role, 'admin');
    const email = `${role}-${randomBytes(5).toString('hex')}@acme.test`;
    const password = role === 'agent' ? 'UiAgent123!' : 'UiViewer123!';
    let created = false;
    render(
      <NewMember
        organizationDomain="acme.test"
        close={() => {}}
        done={() => {
          created = true;
        }}
      />,
    );
    input('Full name', `UI ${role}`);
    input('Username', email.split('@')[0]);
    input('Role', role);
    input('Initial password', password);
    fireEvent.click(screen.getByRole('button', { name: 'Add member' }));
    await waitFor(() => assert.equal(created, true), { timeout: 10_000 });
    cleanup();
    await api('/auth/logout', 'POST');
    const member = await login(email, password);
    assert.equal(member.user.role, role);
    assert.equal(member.user.orgId, owner.organization.id);
    const me = await api<Session>('/auth/me');
    assert.equal(me.user.id, member.user.id);
    assert.equal(me.user.role, role);
    await api('/auth/logout', 'POST');
    console.log(`PASS UI creation -> first ${role} login with the original password; no reset.`);
  }
  assert.equal(
    requests.some((path) => path.endsWith('/password')),
    false,
  );
} finally {
  cleanup();
  if (cookie && cookie !== 'sliq_session=') await api('/auth/logout', 'POST').catch(() => {});
  globalThis.fetch = nativeFetch;
}
