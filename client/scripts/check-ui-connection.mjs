const ui = new URL(process.env.CHECK_UI_URL || 'http://127.0.0.1:5173');
const sessions = [];
let passed = 0;

function ensure(condition, message) {
  if (!condition) throw new Error(message);
}

function pass(message) {
  passed++;
  console.log(`PASS ${message}`);
}

async function request(path, { method = 'GET', body, cookie, status = 200, signal } = {}) {
  const response = await fetch(new URL(path, ui), {
    method,
    signal: signal || AbortSignal.timeout(10_000),
    headers: {
      'X-Sliq-Request': '1',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  ensure(
    response.status === status,
    `${method} ${path}: expected HTTP ${status}, received ${response.status}.`,
  );
  return response;
}

async function json(path, options) {
  const response = await request(path, options);
  try {
    return await response.json();
  } catch {
    throw new Error(`${path} did not return JSON. Check the Vite /api proxy and backend.`);
  }
}

async function login(email, password) {
  const response = await request('/api/auth/login', { method: 'POST', body: { email, password } });
  const headers = response.headers.getSetCookie();
  const sessionHeader = headers.find((header) => header.startsWith('sliq_session='));
  ensure(sessionHeader, 'Login did not return the session cookie through the UI proxy.');
  const cookie = sessionHeader.split(';')[0];
  sessions.push(cookie);
  ensure(/;\s*HttpOnly\b/i.test(sessionHeader), 'The session cookie is missing HttpOnly.');
  ensure(/;\s*SameSite=Lax\b/i.test(sessionHeader), 'The session cookie is missing SameSite=Lax.');
  const identity = await response.json();
  ensure(identity.user?.id && identity.organization?.id, 'Login identity is incomplete.');
  ensure(
    identity.user.orgId === identity.organization.id,
    'Login user/organization IDs do not match.',
  );
  return { cookie, ...identity };
}

async function checkStream(cookie, snapshot, orgId) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  let reader;
  try {
    const response = await request(
      `/api/events/stream?after=${encodeURIComponent(snapshot.cursor)}`,
      { cookie, signal: controller.signal },
    );
    ensure(
      response.headers.get('content-type')?.includes('text/event-stream'),
      'SSE response has the wrong content type.',
    );
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffered = '';
    while (true) {
      const part = await reader.read();
      ensure(!part.done, 'The SSE stream closed before the ready event.');
      buffered += decoder.decode(part.value, { stream: true });
      ensure(buffered.length < 65_536, 'SSE ready event was not received.');
      for (const frame of buffered.split(/\r?\n\r?\n/).slice(0, -1)) {
        if (!/^event: ready\s*$/m.test(frame)) continue;
        const data = frame
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n');
        ensure(
          JSON.parse(data).orgId === orgId,
          'SSE ready event belongs to a different organization.',
        );
        return;
      }
    }
  } finally {
    clearTimeout(timer);
    controller.abort();
    await reader?.cancel().catch(() => {});
  }
}

try {
  const htmlResponse = await request('/');
  const html = await htmlResponse.text();
  ensure(/id=["']root["']/.test(html), 'The UI page is missing the React root element.');
  const moduleTags = [...html.matchAll(/<script\b[^>]*>/gi)]
    .map((match) => match[0])
    .filter((tag) => /type=["']module["']/i.test(tag) && /src=["']/i.test(tag));
  const modulePath = moduleTags.at(-1)?.match(/src=["']([^"']+)["']/i)?.[1];
  ensure(modulePath, 'The UI page is missing its module entry script.');
  const moduleResponse = await request(new URL(modulePath, ui).href);
  ensure(
    moduleResponse.headers.get('content-type')?.includes('javascript'),
    'The UI entry script did not return JavaScript.',
  );
  await moduleResponse.arrayBuffer();
  pass('UI HTML and application entry script are served');

  const health = await json('/api/health');
  ensure(
    health.status === 'ok' && health.database === 'connected',
    'Backend/database health is not ready through the UI proxy.',
  );
  pass('UI /api proxy reaches the healthy PostgreSQL backend');

  const password = process.env.CHECK_PASSWORD || 'SliqDesk123!';
  const admin = await login(process.env.CHECK_EMAIL || 'admin@acme.test', password);
  ensure(admin.user.role === 'admin', 'The primary check account must be an Admin.');
  const me = await json('/api/auth/me', { cookie: admin.cookie });
  ensure(
    me.user.id === admin.user.id && me.user.orgId === admin.user.orgId,
    'The session cookie was not accepted by /auth/me.',
  );
  pass('Login cookie and authenticated current-user request work');

  const stats = await json('/api/tickets/stats', { cookie: admin.cookie });
  for (const field of ['total', 'open', 'in_progress', 'resolved', 'closed', 'overdue', 'mine'])
    ensure(Number.isInteger(stats[field]) && stats[field] >= 0, `Invalid ticket count: ${field}.`);
  ensure(
    Number.isInteger(stats.responseTargetSeconds) && stats.responseTargetSeconds > 0,
    'Response target is missing.',
  );
  const list = await json('/api/tickets?page=1&limit=8', { cookie: admin.cookie });
  ensure(
    Array.isArray(list.tickets) && Number.isInteger(list.pagination?.total),
    'The ticket-list response has an unexpected shape.',
  );
  ensure(
    list.tickets.every(
      (ticket) => ticket.orgId === admin.user.orgId && typeof ticket.commentCount === 'number',
    ),
    'Ticket rows have missing metadata or a different organization.',
  );
  pass('Ticket counts, response target and scoped list match the client contract');

  const directory = await json('/api/tickets/assignees', { cookie: admin.cookie });
  ensure(
    Array.isArray(directory.assignees) &&
      directory.assignees.every(
        (user) => user.id && user.name && ['admin', 'agent'].includes(user.role),
      ),
    'The assignee directory has an unexpected shape.',
  );
  const members = await json('/api/members', { cookie: admin.cookie });
  ensure(
    Array.isArray(members.members) &&
      members.members.every(
        (user) =>
          user.orgId === admin.user.orgId &&
          !('passwordHash' in user) &&
          !('password_hash' in user),
      ),
    'Member data is unsafe or not organization-scoped.',
  );
  pass('Assignee and Admin member APIs respond with scoped public fields');

  const recent = await json('/api/events/recent', { cookie: admin.cookie });
  ensure(
    Array.isArray(recent.events) &&
      Array.isArray(recent.notifications) &&
      typeof recent.cursor === 'string',
    'Recent activity/alert response has an unexpected shape.',
  );
  ensure(
    recent.events.every((event) => event.orgId === admin.user.orgId),
    'Recent activity contains another organization.',
  );
  pass('Recent activity and SLA-alert snapshot match the client contract');
  await checkStream(admin.cookie, recent, admin.user.orgId);
  pass('SSE connection reaches the authenticated organization through the UI proxy');

  const orbit = await login(
    process.env.CHECK_SECOND_EMAIL || 'admin@orbit.test',
    process.env.CHECK_SECOND_PASSWORD || password,
  );
  ensure(
    orbit.user.orgId !== admin.user.orgId,
    'Use accounts from two separate organizations for isolation checks.',
  );
  const orbitRecent = await json('/api/events/recent', { cookie: orbit.cookie });
  ensure(
    orbitRecent.events.every((event) => event.orgId === orbit.user.orgId),
    'Second organization activity is not isolated.',
  );
  if (list.tickets[0]) {
    await (
      await request(`/api/tickets/${list.tickets[0].id}`, { cookie: orbit.cookie, status: 404 })
    ).arrayBuffer();
    await (
      await request(`/api/tickets/${list.tickets[0].id}/comments`, {
        cookie: orbit.cookie,
        status: 404,
      })
    ).arrayBuffer();
    pass('Second organization cannot read the primary organization ticket or comments');
  } else {
    console.log(
      'INFO No primary-organization tickets exist; resource-ID isolation check was skipped.',
    );
  }

  const viewer = await login(
    process.env.CHECK_VIEWER_EMAIL || 'viewer@acme.test',
    process.env.CHECK_VIEWER_PASSWORD || password,
  );
  ensure(
    viewer.user.role === 'viewer' && viewer.user.orgId === admin.user.orgId,
    'Use a Viewer account in the primary organization.',
  );
  await json('/api/tickets/stats', { cookie: viewer.cookie });
  await (await request('/api/members', { cookie: viewer.cookie, status: 403 })).arrayBuffer();
  await (
    await request('/api/tickets/00000000-0000-4000-8000-000000000000', {
      cookie: viewer.cookie,
      method: 'PATCH',
      body: { status: 'resolved' },
      status: 403,
    })
  ).arrayBuffer();
  pass('Viewer can read ticket counts and cannot manage members or change existing tickets');

  const agent = await login(
    process.env.CHECK_AGENT_EMAIL || 'agent@acme.test',
    process.env.CHECK_AGENT_PASSWORD || password,
  );
  ensure(
    agent.user.role === 'agent' && agent.user.orgId === admin.user.orgId,
    'Use an Agent in the primary organization.',
  );
  const assigned = await json('/api/tickets', { cookie: agent.cookie });
  ensure(
    assigned.tickets.every((ticket) => ticket.assigneeId === agent.user.id),
    'An Agent received a ticket assigned to someone else.',
  );
  await (
    await request('/api/tickets', { cookie: agent.cookie, method: 'POST', body: {}, status: 403 })
  ).arrayBuffer();
  pass('Agent reads only assigned tickets and cannot create tickets');

  await (
    await request('/api/auth/logout', {
      cookie: admin.cookie,
      method: 'POST',
      body: {},
      status: 204,
    })
  ).arrayBuffer();
  await (await request('/api/auth/me', { cookie: admin.cookie, status: 401 })).arrayBuffer();
  sessions.splice(sessions.indexOf(admin.cookie), 1);
  pass('Logout revokes the check session');
  console.log(`All ${passed} HTTP UI/API connection checks passed.`);
  console.log('Next: use the browser checklist to verify rendered screens and interactions.');
} catch (error) {
  console.error(`FAIL ${error instanceof Error ? error.message : 'Connection check failed.'}`);
  console.error(
    'Check Docker API health, the running Vite server, its /api proxy and the demo account credentials.',
  );
  process.exitCode = 1;
} finally {
  for (const cookie of sessions) {
    await fetch(new URL('/api/auth/logout', ui), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Sliq-Request': '1', Cookie: cookie },
      body: '{}',
      signal: AbortSignal.timeout(5_000),
    }).catch(() => {});
  }
}
