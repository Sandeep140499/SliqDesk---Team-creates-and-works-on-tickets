# Ticket workflow and normal member login

This cumulative update includes the preceding member-access fixes, dashboards and optional Admin recovery action. You can apply this ZIP directly to the existing project even if you have not installed the preceding member-access ZIP. Accounts, passwords, tickets, assignments, private environment files and the PostgreSQL volume are retained. Installation does not reset passwords, clear data or run seeds.

## Password entered once

An Admin enters the initial password once in Add member. The backend hashes and stores it when creating that member. The member then uses the same email/password on the ordinary login page immediately. There is no activation step, forced first-login change, second password initialization or normal requirement to use Reset password.

The preceding reset instructions were recovery for an existing mismatch, not part of creating every member. Reset is optional if a password is forgotten or the stored credential does not match. Existing passwords are preserved by this installer.

The updated regression was exercised through the actual React NewMember and Auth forms against an isolated PostgreSQL-backed API: an Agent and a Viewer were each created with their own initial password and then logged in with it. Both returned the correct role and organization. The test asserts no reset endpoint was called. It uses jsdom and an HTTP cookie jar, not a human-driven browser; the target computer's actual accounts still need their ordinary login check.

## Status permissions

| Current status     | Admin                              | Assigned Agent            | Other members     |
| ------------------ | ---------------------------------- | ------------------------- | ----------------- |
| Open / In progress | Valid transitions allowed          | Valid transitions allowed | No status changes |
| Resolved           | Reopen to Open or change to Closed | No status changes         | No status changes |
| Closed             | Immutable                          | Immutable                 | Immutable         |

An Agent can mark their own open/in_progress ticket Resolved. Immediately afterward their status control is disabled. Only an Admin can reopen or close it, and a direct Agent API request is also rejected with 403 `RESOLVED_STATUS_FORBIDDEN`. The restriction is based on current status: after an Admin reopens a ticket, its assigned Agent can work on it again. This rule changes status permission only; existing priority/assignee/comment rules remain in place for nonclosed tickets. Viewers remain read-only.

The previous claim-before-status rule also remains: an Agent must first save an assignment to themselves before changing an unassigned ticket's status. Admins can work on unassigned tickets directly. These latest business rules are stricter than the original PDF's general Agent-update permission, and are documented as intentional differences rather than exact conformance to that permission row.

## Overdue rows

The backend sorts matching tickets by overdue first, then creation time and ID, BEFORE pagination. This brings an older overdue ticket ahead of newer normal tickets, including when it would previously have been on another page. The UI adds a tinted row, colored edge and explicit Overdue/response-target label. This applies to Admin, Agent and Viewer lists.

Organization isolation and selected filters still apply. An Agent dashboard continues to start with that Agent's assigned tickets; All tickets and SLA breaches show the workspace's readable tickets. Sorting does not bypass assignment filters or expose another organization's records.

Overdue still means a historical missed first-response target for a high/urgent ticket. It does not mean a new resolution due date. A late reply or status change does not erase a recorded breach, so historical overdue rows can remain highlighted after resolution/closure. API startup adds an inbox ordering index automatically; existing data is retained.

## Install using one ZIP

Download `SliqDesk_Ticket_Workflow_Update.zip` into Downloads. The installer is included. Stop a running host Vite watcher before applying source changes; keep Docker Desktop and the existing database running.

Use **Terminal 1: VS Code PowerShell**:

```powershell
$sliqWorkflowUpdate = Join-Path $HOME 'Downloads\SliqDesk_Ticket_Workflow_Update'

Expand-Archive -LiteralPath "$HOME\Downloads\SliqDesk_Ticket_Workflow_Update.zip" -DestinationPath $sliqWorkflowUpdate -Force

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$sliqWorkflowUpdate\Apply-Ticket-Workflow-Update.ps1" -ProjectPath 'C:\Users\sanjeev\Downloads\Sliqdesk\SliqDesk---Team-creates-and-works-on-tickets'
```

This extracts outside the project. The installer validates payload hashes/paths and backs up existing destination files before replacing any. It copies only source/configuration documentation/tests; no private environment or database data is in the payload. Stop if installation reports an error.

After the installer succeeds, use **Terminal 1 at the project root**:

```powershell
Set-Location 'C:\Users\sanjeev\Downloads\Sliqdesk\SliqDesk---Team-creates-and-works-on-tickets'
node .\scripts\check-project.mjs
docker compose up --build -d --no-deps --force-recreate --wait api worker client
docker compose ps -a
```

The database must already be running. This rebuilds/recreates only API, worker and client, leaving setup/seed untouched. Open [http://localhost:8080](http://localhost:8080), then hard-refresh if necessary. No new dependencies are required.

## Verify member creation without a reset

1. In the normal browser profile, log in as your existing Admin.
2. Add a new Agent using an unused email such as `new.agent@sandeep.test` and initial password `FreshAgent123!`.
3. In a private browser window, use the ordinary login form with that exact email/password. Do not select demo credentials or create another workspace. Expect Agent dashboard immediately.
4. Repeat for a new Viewer with another unused email and password. Expect Viewer dashboard and read-only ticket controls.
5. Existing Rahul/Priya accounts retain their current passwords. Try their original credentials normally. Only if a stored password mismatch remains should the Admin use the optional recovery action. Recreating the member is unnecessary and can disrupt assignments.

## Verify resolved status ownership

As Admin create a Medium ticket assigned to Rahul. As Rahul, change it to In progress and then Resolved, saving each change. After resolution, expect the status selector to be disabled with the Admin-only explanation. As Admin, reopen it or close it using the valid transition. A Closed ticket remains immutable for everyone.

In the member's Swagger at [http://localhost:8080/api/docs/](http://localhost:8080/api/docs/), first check GET /auth/me to confirm the member identity. Take the FULL ticket UUID from GET /tickets. PATCH /tickets/{id} with `{"status":"open"}` while that ticket is Resolved should return 403 for the Agent. The same request in the normal Admin profile's Swagger should return 200. Changing a Closed ticket should return 409 even as Admin.

## Verify overdue ordering/highlight

Create a new High/Urgent ticket and leave it without comments. Check the response target using Swagger GET /tickets/stats. With the default 60-second target and 5-second poll, the worker should flag it shortly after the deadline. Create a newer normal ticket as well: the overdue ticket should rise above that newer row and be highlighted without a manual refresh.

Verify on Admin, Agent and Viewer profiles, respecting the current list/assignee filters. Swagger GET /tickets?page=1&limit=1 should return the matching overdue ticket first; GET /tickets?overdue=false should exclude flagged rows. With more than eight matching tickets, verify the UI's first page still prioritizes overdue tickets. Use independent browser profiles for simultaneous users, since ordinary tabs share cookies.

## Verification performed

- **59 backend tests passed**, including assigned Agent resolution, Admin-only transitions out of Resolved, closed immutability, overdue ordering across pages/roles and tenant/filter isolation.
- **32 client tests passed**, including status control locking and overdue row highlighting for each role.
- React UI creation -> first login against the real PostgreSQL-backed API passed for both Agent and Viewer, using each member's original password and no reset endpoint.
- Ten HTTP checks passed with built client assets and ten through the Vite proxy. Check sessions were cleaned up.
- Backend/client TypeScript, ESLint, Prettier, OpenAPI validation and production builds passed.

The Docker rebuild and visible UI checks for this revision still need to run on the target machine. Clean-clone startup, Git history/real-secret review and repository submission remain pending. The initial-password check does not establish what password is stored in any preexisting account on the user's machine.

For local code checks use **Terminal 2 at the project root**: `npm.cmd run check`, then `npm.cmd run build`, with installed dependencies and the backend test database available. Integration helper source is in `client/tests/integration/member-first-login.tsx`; it is run by an isolated API regression harness and is not part of the ordinary unit-test glob.
