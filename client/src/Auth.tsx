import { useState, type FormEvent } from 'react';
import { CheckCheck, LoaderCircle, ShieldCheck, Sparkles } from 'lucide-react';
import { roles, type Organization, type User } from './types';
import { api } from './api';
import { Logo, errorMessage, titleCase } from './components';
export interface Session {
  user: User;
  organization: Organization;
}
export function Auth({ onLogin }: { onLogin: (session: Session) => void }) {
  const [signup, setSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [organizationEdited, setOrganizationEdited] = useState(false);
  const [demoOrg, setDemoOrg] = useState('acme.test');
  const [demoRole, setDemoRole] = useState('admin');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const loginEmail = String(form.get('email') ?? '').trim();
    const loginPassword = String(form.get('password') ?? '');
    // Read the actual fields so browser/password-manager autofill is respected.
    setEmail(loginEmail);
    setPassword(loginPassword);
    setBusy(true);
    setError('');
    let workspaceCreated = false;
    try {
      if (signup) {
        await api<Session>('/auth/signup', 'POST', {
          email: loginEmail,
          password: loginPassword,
          name: form.get('name'),
          organizationName: form.get('organizationName'),
        });
        workspaceCreated = true;
        setSignup(false);
      }
      onLogin(
        await api<Session>('/auth/login', 'POST', { email: loginEmail, password: loginPassword }),
      );
    } catch (error) {
      setError(
        `${workspaceCreated ? 'Workspace created. Please log in to continue. ' : ''}${errorMessage(error)}`,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="auth-layout">
      <aside className="auth-story">
        <Logo />
        <div className="auth-copy">
          <span className="eyebrow light">LESS FRICTION. MORE CONNECTION.</span>
          <h1>
            Good support
            <br />
            starts with
            <br />
            <em>a calm desk.</em>
          </h1>
          <p>One shared space for your team, your conversations, and every little win.</p>
          <div className="auth-card">
            <div className="auth-card-icon">
              <CheckCheck size={24} />
            </div>
            <div>
              <strong>Every conversation, moving forward.</strong>
              <span>Clear ownership. Live updates. Happier teams.</span>
            </div>
            <Sparkles size={23} />
          </div>
        </div>
        <footer>
          <span>
            <ShieldCheck size={16} />
            Your workspace. Your data.
          </span>
          <span>Made for teams that care.</span>
        </footer>
      </aside>
      <main className="auth-main">
        <span className="auth-topline">A little more clarity. A lot less chaos.</span>
        <div className="auth-form-wrap">
          <span className="section-kicker">WELCOME TO SLIQDESK</span>
          <h2>{signup ? 'Make space for your team.' : 'Welcome back.'}</h2>
          <p>
            {signup
              ? 'Create a workspace and start your first conversation.'
              : 'Admins, Agents and Viewers sign in with the email and password for their account.'}
          </p>
          <form onSubmit={submit}>
            {signup && (
              <>
                <label>
                  Your name
                  <input
                    name="name"
                    placeholder="Alex Morgan"
                    minLength={2}
                    maxLength={80}
                    required
                    autoComplete="name"
                  />
                </label>
                <label>
                  Organization name
                  <input
                    name="organizationName"
                    value={organizationName}
                    onChange={(e) => {
                      setOrganizationEdited(true);
                      setOrganizationName(e.target.value);
                    }}
                    placeholder="Acme Studio"
                    minLength={2}
                    maxLength={80}
                    required
                    autoComplete="organization"
                  />
                </label>
              </>
            )}
            <label>
              Email address
              <input
                name="email"
                type="email"
                maxLength={254}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (signup && !organizationEdited) {
                    const domain = e.target.value.trim().split('@')[1]?.toLowerCase() || '';
                    setOrganizationName(domain);
                  }
                }}
                required
                autoComplete="email"
              />
            </label>
            {signup && (
              <p className="form-hint">
                Your email domain becomes the company suffix for new members. The organization name
                is suggested from it and can be edited.
              </p>
            )}
            <label>
              Password
              <input
                name="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={signup ? 10 : 1}
                maxLength={128}
                autoComplete={signup ? 'new-password' : 'current-password'}
              />
            </label>
            {error && (
              <div className="form-error" role="alert">
                {error}
              </div>
            )}
            <button className="button primary auth-submit" disabled={busy}>
              {busy ? <LoaderCircle className="spin" size={18} /> : null}
              {signup ? 'Create workspace' : 'Log in to your workspace'}
            </button>
          </form>
          <p className="auth-switch">
            {signup ? 'Already have a workspace?' : 'New around here?'}{' '}
            <button
              className="text-button"
              onClick={() => {
                setSignup(!signup);
                setError('');
                setEmail('');
                setPassword('');
                setOrganizationName('');
                setOrganizationEdited(false);
              }}
            >
              {signup ? 'Log in' : 'Create a workspace'}
            </button>
          </p>
          {!signup && (
            <details className="demo-box">
              <summary>Try demo accounts</summary>
              <p>
                These sample accounts require demo data. Your team members use their own email and
                initial password.
              </p>
              <div className="demo-selects">
                <select
                  aria-label="Demo organization"
                  value={demoOrg}
                  onChange={(e) => {
                    setDemoOrg(e.target.value);
                  }}
                >
                  <option value="acme.test">Acme Studio</option>
                  <option value="orbit.test">Orbit Labs</option>
                </select>
                <select
                  aria-label="Demo role"
                  value={demoRole}
                  onChange={(e) => {
                    setDemoRole(e.target.value);
                  }}
                >
                  {roles.map((role) => (
                    <option key={role} value={role}>
                      {titleCase(role)}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() => {
                  setEmail(`${demoRole}@${demoOrg}`);
                  setPassword('SliqDesk123!');
                  setError('');
                }}
              >
                Fill demo credentials
              </button>
              <small>
                Demo password: <code>SliqDesk123!</code>
              </small>
            </details>
          )}
        </div>
        <footer>Thoughtful support, from the very first ticket.</footer>
      </main>
    </div>
  );
}
