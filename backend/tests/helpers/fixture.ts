import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Pool } from 'pg';
import { createApp } from '../../src/app.js';
import { config } from '../../src/config.js';
import { Store } from '../../src/db.js';
import type { Organization, User } from '../../src/types.js';

export const password = 'SliqDesk123!';
interface Identity {
  user: User;
  organization: Organization;
}
export interface RequestOptions {
  method?: string;
  body?: unknown;
  cookie?: string;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

export async function fixture(prefix: string) {
  assert.match(prefix, /^[a-z_]+$/);
  const schema = `${prefix}_test_${randomBytes(8).toString('hex')}`;
  const admin = new Pool({
    connectionString: config.databaseUrl,
    max: 1,
    connectionTimeoutMillis: 5000,
  });
  const url = new URL(config.databaseUrl);
  url.searchParams.set('options', `-c search_path=${schema}`);
  let store = new Store(url.toString());
  let server: Server | undefined;
  let origin = '';
  let ownerCookie = '';
  let schemaCreated = false;
  let closed = false;
  const streams = new Set<() => Promise<void>>();

  async function start() {
    await store.initialize();
    server = createApp(store).listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }
  async function stop() {
    for (const closeStream of [...streams]) await closeStream();
    if (server?.listening) {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server!.close((error) => (error ? reject(error) : resolve())),
      );
    }
  }
  async function request(path: string, options: RequestOptions = {}) {
    const cookie = options.cookie ?? ownerCookie;
    return fetch(`${origin}/api${path}`, {
      method: options.method ?? 'GET',
      signal: options.signal,
      headers: {
        'Content-Type': 'application/json',
        'X-Sliq-Request': '1',
        ...(cookie ? { Cookie: cookie } : {}),
        ...options.headers,
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  }
  async function login(email: string) {
    const response = await request('/auth/login', {
      method: 'POST',
      cookie: '',
      body: { email, password },
    });
    assert.equal(response.status, 200, await response.clone().text());
    const cookie = response.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    return cookie;
  }
  async function signup(email: string, organizationName = 'Test Workspace') {
    const response = await request('/auth/signup', {
      method: 'POST',
      cookie: '',
      body: { name: 'Test Owner', organizationName, email, password },
    });
    assert.equal(response.status, 201, await response.clone().text());
    const identity = (await response.json()) as Identity;
    return { ...identity, cookie: await login(email) };
  }
  async function member(role: User['role'], email = `${role}@example.test`) {
    const response = await request('/members', {
      method: 'POST',
      body: { name: 'Test Member', email, password, role },
    });
    assert.equal(response.status, 201, await response.clone().text());
    const user = (await response.json()).member as User;
    return { user, cookie: await login(email) };
  }
  async function create(fields: Record<string, unknown> = {}, cookie = ownerCookie) {
    const response = await request('/tickets', {
      method: 'POST',
      cookie,
      body: {
        title: 'Customer login problem',
        description: 'Customer cannot access their account.',
        ...fields,
      },
    });
    assert.equal(response.status, 201, await response.clone().text());
    return (await response.json()).ticket;
  }
  async function comment(id: string, text = 'Investigating now.', cookie = ownerCookie) {
    const response = await request(`/tickets/${id}/comments`, {
      method: 'POST',
      cookie,
      body: { body: text },
    });
    assert.equal(response.status, 201, await response.clone().text());
    return (await response.json()).comment;
  }
  async function stream(cookie = ownerCookie, after = '0', lastEventId?: string) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5_000);
    timeout.unref();
    let response: Response;
    try {
      response = await request(`/events/stream?after=${after}`, {
        cookie,
        signal: controller.signal,
        headers: lastEventId ? { 'Last-Event-ID': lastEventId } : {},
      });
    } catch (error) {
      clearTimeout(timeout);
      throw error;
    }
    assert.equal(response.status, 200);
    assert.ok(response.body);
    const reader = response.body.getReader();
    reader.closed.catch(() => {});
    const decoder = new TextDecoder();
    let buffer = '';
    let streamClosed = false;
    async function closeStream() {
      if (streamClosed) return;
      streamClosed = true;
      clearTimeout(timeout);
      controller.abort();
      await reader.cancel().catch(() => {});
      streams.delete(closeStream);
    }
    streams.add(closeStream);
    return {
      async next(type: string) {
        while (true) {
          const end = buffer.indexOf('\n\n');
          if (end >= 0) {
            const frame = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            const lines = frame.split('\n');
            if (lines.includes(`event: ${type}`)) {
              const data = lines.find((line) => line.startsWith('data: '));
              assert.ok(data);
              return JSON.parse(data.slice(6));
            }
            continue;
          }
          const chunk = await reader.read();
          assert.equal(chunk.done, false, 'Stream ended unexpectedly.');
          buffer += decoder.decode(chunk.value, { stream: true });
        }
      },
      async untilClosed() {
        while (!(await reader.read()).done) {
          /* Drain control frames. */
        }
      },
      close: closeStream,
    };
  }
  async function close() {
    if (closed) return;
    closed = true;
    try {
      await stop();
      await store.close();
      if (schemaCreated) await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await admin.end();
    }
  }
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    schemaCreated = true;
    await start();
    const owner = await signup('owner@example.test');
    ownerCookie = owner.cookie;
    return {
      get store() {
        return store;
      },
      owner: owner.user,
      ownerCookie,
      request,
      login,
      signup,
      member,
      create,
      comment,
      stream,
      close,
      async restart() {
        await stop();
        await store.close();
        store = new Store(url.toString());
        await start();
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
