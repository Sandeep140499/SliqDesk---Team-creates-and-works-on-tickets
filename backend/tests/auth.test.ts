import { after, afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Pool } from 'pg';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { Store } from '../src/db.js';
import { hashPassword, verifyPassword } from '../src/password.js';
import type { Organization, User } from '../src/types.js';
import { apiDocument as openApiDocument } from '../src/api-document.js';
import { runInNewContext } from 'node:vm';

const admin = new Pool({
  connectionString: config.databaseUrl,
  max: 1,
  connectionTimeoutMillis: 5000,
});
const password = 'SliqDesk123!';
const signup = {
  name: 'Test Admin',
  organizationName: 'Test Company',
  email: 'admin@example.test',
  password,
};
interface Identity {
  user: User;
  organization: Organization;
}

// Every test creates its OWN schema. Cleanup drops only that generated schema.
// The application's existing public tables, users and sessions are never touched.
async function fixture() {
  const schema = `auth_test_${randomBytes(8).toString('hex')}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const url = new URL(config.databaseUrl);
  url.searchParams.set('options', `-c search_path=${schema}`);
  let store = new Store(url.toString());
  let server: Server | undefined;
  let origin = '';

  async function start() {
    await store.initialize();
    server = createApp(store).listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server!.once('listening', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }
  async function stop() {
    if (server?.listening) {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server!.close((error) => (error ? reject(error) : resolve())),
      );
    }
  }
  try {
    await start();
  } catch (error) {
    await store.close();
    await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    throw error;
  }

  async function request(
    path: string,
    options: {
      method?: string;
      body?: unknown;
      rawBody?: string;
      cookie?: string;
      headers?: Record<string, string>;
    } = {},
  ) {
    return fetch(`${origin}/api${path}`, {
      method: options.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        'X-Sliq-Request': '1',
        ...(options.cookie ? { Cookie: options.cookie } : {}),
        ...options.headers,
      },
      body:
        options.rawBody ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
    });
  }
  async function register(overrides: Record<string, unknown> = {}): Promise<Identity> {
    const response = await request('/auth/signup', {
      method: 'POST',
      body: { ...signup, ...overrides },
    });
    assert.equal(response.status, 201, await response.clone().text());
    return response.json() as Promise<Identity>;
  }
  async function login(email = signup.email) {
    const response = await request('/auth/login', { method: 'POST', body: { email, password } });
    assert.equal(response.status, 200, await response.clone().text());
    const cookie = response.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    return { response, cookie };
  }
  return {
    get store() {
      return store;
    },
    request,
    register,
    login,
    async restart() {
      await stop();
      await store.close();
      store = new Store(url.toString());
      await start();
    },
    async close() {
      await stop();
      await store.close();
      await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    },
  };
}

after(async () => {
  await admin.end();
});

describe('password hashing', () => {
  it('uses independent salts and verifies the stored scrypt-v1 format', async () => {
    const first = await hashPassword(password);
    const second = await hashPassword(password);
    assert.notEqual(first, second);
    assert.match(first, /^scrypt-v1:[a-f0-9]{32}:[a-f0-9]{128}$/);
    assert.equal(await verifyPassword(password, first), true);
    assert.equal(await verifyPassword('WrongPassword!', first), false);
    assert.equal(await verifyPassword(password, ''), false);
    assert.equal(await verifyPassword(password, 'scrypt-v1:bad:bad'), false);
  });
});

describe('PostgreSQL authentication API', () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeEach(async () => {
    f = await fixture();
  });
  afterEach(async () => {
    await f?.close();
  });

  it('reports database readiness', async () => {
    const response = await f.request('/health');
    assert.equal(response.status, 200);
    assert.equal((await response.json()).database, 'connected');
  });

  it('serves the documented contract before the API 404 fallback', async () => {
    const response = await f.request('/openapi.json');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type')!, /application\/json/);
    assert.deepEqual(await response.json(), openApiDocument);
    // Auth endpoints remain required as other modules add documented paths.
    for (const path of ['/auth/login', '/auth/logout', '/auth/me', '/auth/signup', '/health']) {
      assert.ok(Object.hasOwn(openApiDocument.paths, path), `Missing auth documentation: ${path}`);
    }
  });

  it('serves local Swagger assets and adds the write header in its browser configuration', async () => {
    const response = await f.request('/docs/');
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /SliqDesk API Explorer/);
    assert.match(html, /src="\.\/swagger-ui-init\.js"/);
    const csp = response.headers.get('content-security-policy')!;
    assert.match(csp, /script-src 'self'/);
    assert.ok(!csp.includes('upgrade-insecure-requests'));

    for (const asset of [
      'swagger-ui.css',
      'swagger-ui-bundle.js',
      'swagger-ui-standalone-preset.js',
    ]) {
      const assetResponse = await f.request(`/docs/${asset}`);
      assert.equal(assetResponse.status, 200, asset);
      assert.ok((await assetResponse.text()).length > 100, asset);
    }

    const initializer = await f.request('/docs/swagger-ui-init.js');
    assert.equal(initializer.status, 200);
    interface BrowserConfig {
      withCredentials: boolean;
      validatorUrl: null;
      swaggerDoc?: unknown;
      spec: { openapi: string };
      requestInterceptor: (request: { headers?: Record<string, string> }) => {
        headers: Record<string, string>;
      };
    }
    let browserConfig: BrowserConfig | undefined;
    const window = {
      location: { search: '', origin: 'http://localhost:3001' },
      onload: () => {},
    };
    const swaggerBundle = Object.assign(
      (options: BrowserConfig) => {
        browserConfig = options;
        return { initOAuth() {}, authActions: { authorize() {} } };
      },
      { presets: { apis: {} }, plugins: { DownloadUrl: {} } },
    );
    runInNewContext(await initializer.text(), {
      window,
      SwaggerUIBundle: swaggerBundle,
      SwaggerUIStandalonePreset: {},
    });
    window.onload();
    assert.ok(browserConfig);
    assert.equal(browserConfig.withCredentials, true);
    assert.equal(browserConfig.validatorUrl, null);
    assert.equal(browserConfig.swaggerDoc, undefined);
    assert.equal(browserConfig.spec.openapi, '3.0.3');
    const request = browserConfig.requestInterceptor({ headers: { Accept: 'application/json' } });
    assert.equal(request.headers['X-Sliq-Request'], '1');
    assert.equal(request.headers.Accept, 'application/json');
    assert.equal(browserConfig.requestInterceptor({}).headers['X-Sliq-Request'], '1');
  });

  it('creates one organization and its Admin without returning password data', async () => {
    const identity = await f.register();
    assert.equal(identity.user.role, 'admin');
    assert.equal(identity.user.orgId, identity.organization.id);
    assert.ok(!JSON.stringify(identity).includes('password'));
    const stored = await f.store.get<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE id=$1',
      identity.user.id,
    );
    assert.match(stored!.password_hash, /^scrypt-v1:/);
    assert.notEqual(stored!.password_hash, password);
  });

  it('rejects duplicate email case-insensitively and rolls back the new organization', async () => {
    await f.register();
    const response = await f.request('/auth/signup', {
      method: 'POST',
      body: { ...signup, email: 'ADMIN@EXAMPLE.TEST', organizationName: 'Must roll back' },
    });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).error.code, 'EMAIL_EXISTS');
    assert.equal(
      (await f.store.get<{ count: number }>('SELECT COUNT(*)::int AS count FROM organizations'))!
        .count,
      1,
    );
    assert.equal(
      await f.store.get('SELECT id FROM organizations WHERE name=$1', 'Must roll back'),
      undefined,
    );
  });

  it('rejects a client-supplied role or organization ID', async () => {
    for (const extra of [{ role: 'viewer' }, { orgId: randomUUID() }]) {
      const response = await f.request('/auth/signup', {
        method: 'POST',
        body: { ...signup, ...extra },
      });
      assert.equal(response.status, 400);
    }
    assert.equal(
      (await f.store.get<{ count: number }>('SELECT COUNT(*)::int AS count FROM users'))!.count,
      0,
    );
  });

  it('rejects weak passwords and invalid email addresses', async () => {
    for (const fields of [{ password: 'short' }, { email: 'invalid' }]) {
      const response = await f.request('/auth/signup', {
        method: 'POST',
        body: { ...signup, ...fields },
      });
      assert.equal(response.status, 400);
      assert.equal((await response.json()).error.code, 'VALIDATION_ERROR');
    }
  });

  it('logs in with a cookie and returns only safe user fields', async () => {
    const registered = await f.register();
    const { response, cookie } = await f.login();
    assert.match(response.headers.get('set-cookie')!, /HttpOnly/i);
    assert.match(response.headers.get('set-cookie')!, /SameSite=Lax/i);
    assert.match(cookie, /^sliq_session=[a-f0-9]{64}$/);
    const data = await response.json();
    assert.equal(data.user.id, registered.user.id);
    assert.equal(data.user.passwordHash, undefined);
    assert.equal(data.user.password_hash, undefined);
    assert.equal(data.user.password, undefined);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  });

  it('uses the same error for an incorrect password and an unknown account', async () => {
    await f.register();
    const responses = [];
    for (const body of [
      { email: signup.email, password: 'WrongPassword!' },
      { email: 'missing@example.test', password },
    ]) {
      const response = await f.request('/auth/login', { method: 'POST', body });
      assert.equal(response.status, 401);
      responses.push(await response.json());
    }
    assert.deepEqual(responses[0], responses[1]);
  });

  it('requires an authenticated session for /me', async () => {
    assert.equal((await f.request('/auth/me')).status, 401);
    assert.equal((await f.request('/auth/me', { cookie: 'sliq_session=invalid' })).status, 401);
    assert.equal(
      (await f.request('/auth/me', { cookie: `sliq_session=${'0'.repeat(64)}` })).status,
      401,
    );
  });

  it('stores a hash instead of the raw session token and reads current user data', async () => {
    const identity = await f.register();
    const { cookie } = await f.login();
    const token = cookie.slice('sliq_session='.length);
    const session = await f.store.get<{ token_hash: string; org_id: string }>(
      'SELECT token_hash,org_id FROM sessions WHERE user_id=$1',
      identity.user.id,
    );
    assert.notEqual(session!.token_hash, token);
    assert.match(session!.token_hash, /^[a-f0-9]{64}$/);
    assert.equal(session!.org_id, identity.organization.id);
    const response = await f.request('/auth/me', { cookie });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.id, identity.user.id);
  });

  it('keeps a session after the API instance and its pool restart', async () => {
    const identity = await f.register();
    const { cookie } = await f.login();
    await f.restart();
    const response = await f.request('/auth/me', { cookie });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.id, identity.user.id);
  });

  it('returns current roles rather than caching a role in the cookie', async () => {
    const identity = await f.register();
    const { cookie } = await f.login();
    await f.store.run("UPDATE users SET role='viewer' WHERE id=$1", identity.user.id);
    const response = await f.request('/auth/me', { cookie });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.role, 'viewer');
  });

  it('rejects removed users even when their session row still exists', async () => {
    const identity = await f.register();
    const { cookie } = await f.login();
    await f.store.run('UPDATE users SET removed_at=NOW() WHERE id=$1', identity.user.id);
    assert.equal((await f.request('/auth/me', { cookie })).status, 401);
    const login = await f.request('/auth/login', {
      method: 'POST',
      body: { email: signup.email, password },
    });
    assert.equal(login.status, 401);
  });

  it('rejects expired sessions', async () => {
    await f.register();
    const { cookie } = await f.login();
    await f.store.run("UPDATE sessions SET expires_at=NOW()-INTERVAL '1 second'");
    assert.equal((await f.request('/auth/me', { cookie })).status, 401);
  });

  it('revokes the stored session on logout so replaying the old cookie fails', async () => {
    await f.register();
    const { cookie } = await f.login();
    const response = await f.request('/auth/logout', { method: 'POST', body: {}, cookie });
    assert.equal(response.status, 204);
    assert.match(response.headers.get('set-cookie')!, /sliq_session=;/);
    assert.equal(
      (await f.store.get<{ count: number }>('SELECT COUNT(*)::int AS count FROM sessions'))!.count,
      0,
    );
    assert.equal((await f.request('/auth/me', { cookie })).status, 401);
    assert.equal((await f.request('/auth/logout', { method: 'POST', body: {} })).status, 204);
  });

  it('returns the session organization even if a caller supplies another orgId', async () => {
    const first = await f.register();
    const second = await f.register({
      email: 'other@example.test',
      organizationName: 'Other Company',
    });
    const { cookie } = await f.login();
    const response = await f.request(`/auth/me?orgId=${second.organization.id}`, { cookie });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).organization.id, first.organization.id);
  });

  it('prevents a session from linking a user to another organization at the database layer', async () => {
    const first = await f.register();
    const second = await f.register({
      email: 'other@example.test',
      organizationName: 'Other Company',
    });
    await assert.rejects(
      () =>
        f.store.run(
          'INSERT INTO sessions(token_hash,org_id,user_id,expires_at) VALUES($1,$2,$3,$4)',
          'f'.repeat(64),
          second.organization.id,
          first.user.id,
          new Date(Date.now() + 60000),
        ),
      (error: unknown) =>
        typeof error === 'object' && error !== null && 'code' in error && error.code === '23503',
    );
  });

  it('rejects writes without the custom header, cross-site writes and simple-form bodies', async () => {
    for (const headers of [
      { 'X-Sliq-Request': '' },
      { 'Sec-Fetch-Site': 'cross-site' },
      { 'Content-Type': 'text/plain' },
    ] as Array<Record<string, string>>) {
      const response = await f.request('/auth/login', { method: 'POST', body: {}, headers });
      assert.equal(response.status, 403);
      assert.equal((await response.json()).error.code, 'INVALID_REQUEST');
    }
  });

  it('returns JSON for malformed, oversized and unknown API requests', async () => {
    const malformed = await f.request('/auth/login', { method: 'POST', rawBody: '{' });
    assert.equal(malformed.status, 400);
    assert.equal((await malformed.json()).error.code, 'INVALID_JSON');
    const oversized = await f.request('/auth/login', {
      method: 'POST',
      body: { payload: 'x'.repeat(40000) },
    });
    assert.equal(oversized.status, 413);
    assert.equal((await oversized.json()).error.code, 'PAYLOAD_TOO_LARGE');
    const missing = await f.request('/does-not-exist');
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).error.code, 'NOT_FOUND');
  });

  it('limits login attempts', async () => {
    let status = 0;
    for (let attempt = 0; attempt < 21; attempt++) {
      const response = await f.request('/auth/login', { method: 'POST', body: {} });
      status = response.status;
      await response.arrayBuffer();
    }
    assert.equal(status, 429);
  });
});
