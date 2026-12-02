# SliqDesk React client

Includes signup/login/logout, session restoration, the ticket inbox, search and status/priority/assignee filters, pagination, ticket creation, ticket details and property updates, paginated comments, Admin member creation/role changes/password reset/removal, activity, persisted SLA notifications and live SSE refreshes. Controls follow the current user's role; the API independently enforces permissions and tenant isolation.

## Start with the existing backend

From `client/` in VS Code:

```powershell
npm.cmd ci --include=dev
npm.cmd run check
npm.cmd run build
npm.cmd run dev
```

If npm reports a blocked esbuild install script, approve that package and rebuild it before the checks:

```powershell
npm.cmd install-scripts approve esbuild
npm.cmd rebuild esbuild
```

Open [http://localhost:5173](http://localhost:5173). Keep this terminal running. Vite forwards `/api` to `http://127.0.0.1:3001` by default. The API and worker can keep running in Docker. `.env.example` documents the optional `API_PROXY_TARGET` override. Never put a database password or session token in a `VITE_` variable.

The complete root Compose file also serves the production client at [http://localhost:8080](http://localhost:8080), with `/api` proxied by Nginx. See the root README.

## Checks

`npm.cmd run check` runs file presence, TypeScript, ESLint, Prettier, five API-helper tests and thirty-four React DOM interaction tests. The interaction tests use jsdom, simulated API responses and an event-stream fixture; they test rendered controls and submitted payloads. `npm.cmd run build` produces the production bundle.

With Vite still running, use a second VS Code terminal:

```powershell
npm.cmd run check:connection
```

For the Compose client instead:

```powershell
$env:CHECK_UI_URL = 'http://127.0.0.1:8080'
npm.cmd run check:connection
Remove-Item Env:CHECK_UI_URL
```

The ten HTTP checks cover UI assets, health through the proxy, login cookie flags, identity, scoped tickets/counts/directories, SSE readiness, cross-tenant denial, Viewer write denial and logout. They use independent sessions and log out on completion. They do not execute browser clicks or create business records. Default accounts are `admin@acme.test`, `admin@orbit.test` and `viewer@acme.test`, with `SliqDesk123!`. See `scripts/check-ui-connection.mjs` for environment overrides if you changed those demo credentials.

## Browser acceptance checklist

1. Log in as `admin@acme.test`. Create a high-priority ticket using **New ticket**; open its detail drawer. Change priority, status and assignee; save and refresh to confirm persistence.
2. Filter by status, priority and assignee. Search for the ticket title. With more than eight matching tickets, use the pagination controls.
3. Add a comment. Open the same workspace in another independent browser profile and confirm list/detail/comment changes appear without pressing refresh. Ordinary tabs share cookies; use a private window or separate profile for a different account.
4. Open **Team members**. Add a member, change their role and remove them. The only Admin cannot be demoted or removed. Removing a signed-in member must revoke access.
5. Log in as `agent@acme.test`. The Agent dashboard starts with assigned tickets. Priority/assignee can be edited on own or unassigned tickets; status requires current assignment while open/in_progress, so claim and save unassigned work first. Once resolved, only an Admin can reopen or close the ticket. Another agent's assigned ticket can be read and commented on, but its properties cannot be edited. Member management is absent.
6. Log in as `viewer@acme.test`. The Viewer dashboard and tickets/comments are read-only. Ticket creation, property editing, adding comments and member-management controls are absent.
7. As Admin, resolve a ticket and then close it. A closed ticket has disabled property fields and no comment form.
8. Create a **new** high/urgent ticket and leave it without a comment. Keep the worker running. After the default 60-second deadline plus polling delay, the alert, SLA view and activity should update automatically. A later reply does not erase a historical breach.
9. Log in as `admin@orbit.test` in an independent browser profile. Acme tickets, members and events must not appear. Refresh and log out to verify session restoration and revocation.
10. Try a narrow browser width and keyboard navigation. Check the browser console and Network panel for unexpected failures. An initial `/auth/me` 401 before login is expected.

## Source guide

| File                   | Responsibility                                                                     |
| ---------------------- | ---------------------------------------------------------------------------------- |
| `src/App.tsx`          | Session startup, navigation, inbox, filters, pagination, dashboard and SSE refresh |
| `src/Auth.tsx`         | Login, organization signup and demo selectors                                      |
| `src/forms.tsx`        | Ticket creation and Admin member creation                                          |
| `src/TicketDetail.tsx` | Detail drawer, property changes, comments and stale-edit handling                  |
| `src/Team.tsx`         | Member role changes/password reset/removal and activity timeline                   |
| `src/api.ts`           | Cookie-aware JSON requests, write header and structured errors                     |
| `src/types.ts`         | API response types and status transitions                                          |
| `src/components.tsx`   | Shared accessible dialogs and presentation components                              |
| `src/styles.css`       | Desktop and mobile presentation                                                    |

No token is stored in localStorage. The browser sends the HttpOnly session cookie at the same origin. Live events trigger API refetches so the server remains the source of truth.

## Member login and recovery

The ordinary login form accepts every role, starts blank and reads submitted fields including password-manager autofill. Demo choices only affect credentials after clicking Fill demo credentials. Login uses the server-returned role to open an Admin, Agent or Viewer dashboard. Admins can reset another member’s password from the key icon in Team members; old sessions/streams are revoked without recreating the user. See the root `MEMBER_ACCESS_UPDATE.md` for current account IDs, Swagger requests and Windows installation steps.

## Current ticket workflow

Overdue rows have a tinted background, edge marker and text label for every role. The server orders them first before pagination without bypassing organization/filter/assignee scope. The normal member flow is Add member with an initial password once, then login with that exact password; reset is optional recovery. An isolated PostgreSQL-backed React form integration also verifies Agent and Viewer creation followed by first login without calling the reset endpoint. See `TICKET_WORKFLOW_UPDATE.md`.

## Final permissions and email form

Admins and Viewers can create tickets; Agent creation is hidden and rejected by the API. Viewer requests start unassigned. Only Admins assign work. Agents see only their assigned tickets, including counts, comments, alerts and activity. Viewers read all company tickets/statuses; existing-ticket updates and replies remain read-only. Resolved status is Admin-only; closed tickets cannot change.

The Add member form suggests a local username from the full name and displays the pinned company suffix. It sends username, name, role and one initial password. The API derives the actual email from the organization record. Login still requires the full email and that password; reset is optional recovery.

Ticket details and comments load independently, have retry controls and discard cached data on access loss. Controls are sized for readable selected text on desktop/mobile. See the root FINAL_DEMO_UPDATE.md and VERIFICATION.md.
