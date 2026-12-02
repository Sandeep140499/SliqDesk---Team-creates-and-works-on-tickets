# SliqDesk

An organization-scoped support desk built with React, TypeScript, Express and PostgreSQL. Admins manage their company and assignments. Admins and Viewers create tickets. Agents see and work only on their assigned tickets; Viewers track all company tickets and statuses. Ticket changes, comments and SLA alerts update live through Server-Sent Events.

The cumulative ticket-workflow update includes member login, role-specific dashboards, optional Admin password recovery, Admin-only transitions out of Resolved and highlighted overdue-first inboxes. The installer updates selected source/docs/tests while preserving existing accounts, tickets, private environment files and the database volume. See `TICKET_WORKFLOW_UPDATE.md` for the cumulative update and the normal one-password member login flow.

## Start the assembled project

Docker Desktop must be running with Linux containers. From the project root:

```powershell
docker compose up --build -d --wait
docker compose ps -a
```

Compose configures PostgreSQL, an idempotent setup/seed job, API, SLA worker and production React client. No host npm installation or manual schema/seed command is required for that path. The setup job exiting with code 0 is expected.

| Address                                                              | Purpose                    |
| -------------------------------------------------------------------- | -------------------------- |
| [http://localhost:8080](http://localhost:8080)                       | Full web application       |
| [http://localhost:3001/api/docs/](http://localhost:3001/api/docs/)   | Swagger UI                 |
| [http://localhost:3001/api/health](http://localhost:3001/api/health) | API/database readiness     |
| `127.0.0.1:5433`                                                     | PostgreSQL from host tools |

Root `.env.example` contains local defaults; Compose uses those defaults even without a root `.env`. Private backend `.env` applies to host development; Compose supplies its own backend environment. `CLIENT_HOST_PORT`, `API_HOST_PORT` and `POSTGRES_HOST_PORT` can avoid port conflicts. The local demo database password is public fixture data, not a production credential.

Use `docker compose stop` to stop services while retaining data. The volume key remains `sliqdesk-postgres`. Keep the same project directory when applying this update so Compose reuses the existing project and volume. Do not remove the volume to install this update.

## Demo logins

All six demo accounts use **`SliqDesk123!`**. Their records and sample tickets are created automatically. Repeated setup preserves existing edits and accounts.

| Organization | Admin              | Agent              | Viewer              |
| ------------ | ------------------ | ------------------ | ------------------- |
| Acme Studio  | `admin@acme.test`  | `agent@acme.test`  | `viewer@acme.test`  |
| Orbit Labs   | `admin@orbit.test` | `agent@orbit.test` | `viewer@orbit.test` |

Use separate browser profiles or a private window to demonstrate two users simultaneously. Ordinary tabs share the session cookie. Signup creates an organization and its Admin; the client then makes a separate login request.

## Development and verification

For host development, use Node 24.15 or newer within Node 24 and install both locked dependency sets:

```powershell
npm.cmd run install:all
```

If npm reports a blocked esbuild script, run `npm.cmd --prefix client install-scripts approve esbuild` and `npm.cmd --prefix client rebuild esbuild`. Keep Docker API/worker running and start only the client with `npm.cmd run dev`; open [http://localhost:5173](http://localhost:5173).

Alternatively, stop the Docker API/worker, keep `db` running, configure `backend/.env` from its example, then run `npm.cmd run dev:backend`, `npm.cmd run dev:worker` and `npm.cmd run dev` in separate terminals. Avoid running a host API and Docker API on port 3001 simultaneously.

With PostgreSQL reachable through the backend's test configuration, one command runs both projects' checks:

```powershell
npm.cmd run check
npm.cmd run build
```

Backend checks include TypeScript, ESLint, Prettier, OpenAPI validation and 59 critical tests. Client checks include file presence, TypeScript, ESLint, Prettier and 32 API-helper/React DOM tests. Backend tests cover tenant isolation, RBAC, sessions, membership races, transitions, closed tickets, comments, events, restarts, SLA sweeps and idempotent seeds. Client tests exercise forms, role controls, filters/pagination, stale edits and live refreshes.

For a running production client, check the real proxy/API connection:

```powershell
$env:CHECK_UI_URL = 'http://127.0.0.1:8080'
npm.cmd --prefix client run check:connection
Remove-Item Env:CHECK_UI_URL
```

This is an HTTP smoke check, not a browser interaction test. The client README includes the complete browser acceptance checklist.

## SLA demonstration

1. Log in as Acme Admin and create a **new** high/urgent ticket.
2. Leave it without an Admin/Agent comment. Keep the UI and worker running.
3. After `SLA_TIMEOUT_SECONDS` (default 60) plus the polling interval (default 5 seconds), observe the overdue ticket, notification and activity without refreshing.
4. Add a late comment: the reply is saved and the historical missed target remains visible.
5. For the timely case, create another high/urgent ticket and comment before its deadline. It should not be marked overdue.
6. For restart safety, stop the worker before another ticket's deadline, wait past the deadline and restart it. The pending breach should be recorded once.

Configuration is global for this assignment: `SLA_TIMEOUT_SECONDS` and `SLA_POLL_INTERVAL_MS`. Recreate API/worker after changing their Compose environment settings. Low/medium priorities and closed tickets are excluded. First response uses the comment author's role at the time of writing. A late reply does not turn a missed target into a timely response.

## Architecture

```mermaid
flowchart TD
  UI[React client] --> Proxy[Vite or Nginx]
  Proxy --> API[Express API]
  API --> Auth[Session and role checks]
  Auth --> DB[(PostgreSQL)]
  Worker[SLA worker] --> DB
  DB --> History[Persisted events]
  History --> SSE[Organization SSE stream]
  SSE --> UI
```

The session determines organization identity. Clients cannot choose an organization in ticket/member writes. Queries use parameters and tenant predicates; related records also use organization-aware database constraints. Passwords use salted scrypt hashes. Random session tokens are sent only in an HttpOnly, SameSite cookie; the database stores their hashes. Removed/expired/revoked users lose access. Writes require the custom header and appropriate request content/site checks.

Business writes and event history commit together. SSE exposes only events allowed by the current organization, role and assignment and resumes from a persisted cursor. The separate worker queries deadlines in PostgreSQL, locks competing work and persists overdue transitions. It does not depend on an in-memory timer surviving a restart.

## Decisions and assumptions

- PostgreSQL provides relational constraints, transactions and durable event/SLA state. SQL is explicit; an ORM and Redis were unnecessary at the initial scale.
- SSE fits server-to-browser updates while REST handles writes. It adds reconnect/cursor logic, and every tab uses a connection. Nginx buffering is disabled for streams.
- Sessions allow server-side revocation and immediate role changes. Production HTTPS requires `COOKIE_SECURE=true`, protected secrets and an appropriate reverse-proxy configuration.
- A user has one active organization/account role. Active emails are unique case-insensitively. Signup always creates an Admin.
- Member removal is soft removal to preserve history. At least one Admin must remain, including concurrent role changes.
- Final requested permissions override the original PDF: Admins and Viewers create; only Admins assign; Agents see/update/comment only their assigned tickets; Viewers read every company ticket and can create unassigned requests but cannot update or comment. Once resolved, only an Admin changes status. Closed tickets remain immutable. See `FINAL_DEMO_UPDATE.md` for the exact matrix.
- The signup Admin email pins the company email domain. Member creation accepts a local username and the server constructs the full email. Existing company names, account IDs, emails and password hashes are retained. Domains are convenience metadata; the organization UUID and session authorize access, not a claimed domain.
- Ticket detail and comment requests load independently and offer retries. A lost assignment clears cached Agent details. Select controls have explicit height/padding and responsive columns.

- Allowed transitions: open to in progress/resolved; in progress to open/resolved; resolved to open/closed. Closed tickets are immutable, including comments.
- Ticket edits send `expectedUpdatedAt` to detect stale writes. The client asks the user to reload rather than overwrite newer work.
- An overdue flag records a historical first-response breach. Later replies or closing do not erase it. The deadline starts at creation, uses current eligible priority and excludes currently closed tickets.
- The client refetches authoritative data after live events. List pages contain eight tickets, comment pages twenty, and activity shows the most recent fifty events.
- Email delivery, billing, uploads and invitation links are outside the required scope. Admins create members with initial passwords and can reset another active member’s password within their organization. A reset uses a salted hash, revokes existing sessions and preserves the member ID and assignments. Self-reset is rejected by this administrative endpoint.

## API overview

Swagger is at `/api/docs/`; the OpenAPI JSON and Postman collection are in `backend/`. Login in Swagger before protected operations; its browser session cookie is reused and the write header is added automatically.

| Area           | Routes under `/api`                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------- |
| Health         | `GET /health`                                                                                           |
| Authentication | `POST /auth/signup`, `POST /auth/login`, `GET /auth/me`, `POST /auth/logout`                            |
| Members        | `GET/POST /members`, `PATCH /members/{id}/role`, `PATCH /members/{id}/password`, `DELETE /members/{id}` |
| Tickets        | `GET/POST /tickets`, `GET /tickets/stats`, `GET /tickets/assignees`, `GET/PATCH /tickets/{id}`          |
| Comments       | `GET/POST /tickets/{id}/comments`                                                                       |
| Events         | `GET /events/recent`, `GET /events`, `GET /events/stream`                                               |

The ticket list accepts status, priority, assignee, search, overdue, page and limit. Overdue rows are ordered first before pagination and highlighted for all roles, within the current organization and filters. Errors use `{ "error": { "code": "...", "message": "..." } }`; validation errors may include fields. Invalid/unauthenticated/forbidden/not-found/conflicting input uses the corresponding HTTP status. JSON writes include `X-Sliq-Request: 1`. Organization identity comes from the session.

## Requirement status

“Done” describes the assembled implementation and automated evidence. Chromium browser checks use an isolated local test database; the user's Windows Docker images and a clean checkout require their own acceptance check.

| PDF requirement                                  | Status                       | Evidence / remaining work                                                                                                                                                                                                          |
| ------------------------------------------------ | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Separate React client and Express backend        | Done                         | `client/` and existing `backend/`                                                                                                                                                                                                  |
| Organization signup and login/logout             | Done                         | Backend auth tests; client signup/login flow                                                                                                                                                                                       |
| Business data scoped to organization             | Done                         | Cross-tenant tests and database constraints                                                                                                                                                                                        |
| Admin member add/change role/remove              | Done                         | Member API tests; full Admin UI and interaction tests                                                                                                                                                                              |
| Admin/Agent/Viewer permissions                   | Partial against original PDF | Final custom rules make Admin/Viewer creators, restrict Agents to assigned tickets, reserve assignment for Admins and make resolved-status changes Admin-only. The original PDF allows broader Agent access and read-only Viewers. |
| Create/list/view/update tickets                  | Done                         | Ticket API tests and full UI                                                                                                                                                                                                       |
| Status workflow and closed immutability          | Done                         | Backend transition tests; closed UI test                                                                                                                                                                                           |
| Status/priority/assignee filters and pagination  | Done                         | Backend tests; client request interaction test                                                                                                                                                                                     |
| Comment creation/listing                         | Done                         | Backend comment tests and detail UI test                                                                                                                                                                                           |
| Live ticket/comment changes and isolation        | Done                         | SSE/replay tests; client live refresh test                                                                                                                                                                                         |
| High/urgent deadline and live overdue alert      | Done                         | Worker tests and persisted notification UI                                                                                                                                                                                         |
| Configurable/restart-safe background processing  | Done                         | Config/concurrent sweep/restart tests                                                                                                                                                                                              |
| Two demo organizations with all roles/tickets    | Done                         | Idempotent seed tests and demo login table                                                                                                                                                                                         |
| Safe environment examples                        | Done                         | Local fixture defaults; private env excluded                                                                                                                                                                                       |
| Lint/format and one test/check command           | Done                         | Root `npm.cmd run check` runs both projects                                                                                                                                                                                        |
| Setup/API/architecture/decisions/scaling/AI docs | Done                         | This README, client README and FINAL_DEMO_UPDATE.md                                                                                                                                                                                |
| Fresh-clone `docker compose up` starts all       | Partial                      | Previous five-service startup succeeded on the user’s host; this code update and a clean checkout still need target-host verification.                                                                                             |
| End-to-end visual/browser acceptance             | Partial                      | React DOM and real PostgreSQL/HTTP checks pass; a Chromium executable is unavailable here. Verify rendering/click flow on the target Windows Docker client.                                                                        |
| Public repo, progressive commits, safe history   | Not done                     | Verify actual Git repository/history before submission                                                                                                                                                                             |
| Submit public repository link                    | Not done                     | User submission after acceptance                                                                                                                                                                                                   |
| Optional Redis/cache/CI/per-org throttles        | Not done                     | Outside required implementation                                                                                                                                                                                                    |

## At 100 times the traffic

Measure query latency and stream/worker lag first. Add indexes from query plans, keyset pagination for large histories, event retention/bounded replay, and connection/pool limits. Move fan-out to PostgreSQL notifications or a broker when multiple API replicas make per-stream polling expensive. Partition worker work fairly across organizations and add backpressure/metrics. Add tenant rate limits and scoped caching only where measured, with invalidation after transactional writes. Add backups, migration discipline, tracing and CI. Database row-level security could add defense in depth alongside application scoping.

## AI tools and review

ChatGPT / OpenAI Codex assisted with scaffolding, implementation, documentation and tests. Outputs were reviewed through type/lint/format checks and automated tests. One corrected suggestion was the earlier overview-only client: it missed the PDF's ticket and Admin screens, so it was replaced with the full workflows and interaction tests. An earlier OpenAPI test also assumed a fixed auth/member-only path list; it was corrected as ticket/event routes were added. No SaaS starter was used.

## Before submitting

Use FINAL_DEMO_UPDATE.md for the existing Windows project. Run the target-host browser checklist and a fresh-clone Compose acceptance check before submission. Verify the actual repository is public with understandable progressive commits. Inspect tracked files and history for real credentials before publishing. Ensure private `.env`, dependencies, build outputs and database files are excluded. Submit the requested repository link after acceptance. This update does not publish a repository or send a submission message.
