# Member login, dashboards and status permissions

This update keeps your existing organization, Admin, Rahul, Priya, tickets and assignments. It updates selected backend/client source, documentation and tests. It does not reset the database, run seeds, replace private environment files or change the authentication design. Existing HttpOnly cookie sessions remain in use.

## What changed

- Login fields start blank and have email/password names. Submission reads the actual form fields so browser/password-manager autofill is included.
- Demo choices are collapsed under **Try demo accounts** and fill credentials only after **Fill demo credentials** is clicked. They do not replace a member's typed email/password merely because a demo option changed.
- Every role uses the same login endpoint. The server-returned role selects the landing dashboard: Admin manages the workspace, Agent starts with assigned tickets, Viewer gets read-only workspace access.
- Admins can reset another active member's password from the key icon in Team members. Resetting preserves the user ID and assignments, stores a fresh salted hash and revokes that member's existing sessions, including open streams. This resolves an unknown or mismatched initial password without deleting/recreating the account.
- Status changes are checked on the server and reflected by the UI: Admin or current assignee while open/in_progress; transitions out of Resolved are Admin-only. An Agent can claim an unassigned ticket, save, then change status. Combining claim and status change in one request is rejected.
- Swagger and the Postman collection document `PATCH /members/{id}/password` and the updated ticket policy.

Your member-list response proves the accounts exist and are active in the same organization. It does not prove their stored password matches the expected initial password. The precise cause of the previous credential failure has not been confirmed on your computer. This update removes the demo/autofill ambiguities and provides a supported Admin recovery path; it does not silently overwrite anyone's password on installation.

## Permission matrix

| Action                                             | Admin                          | Agent                                                                    | Viewer |
| -------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------ | ------ |
| Log in with own credentials                        | Yes                            | Yes                                                                      | Yes    |
| Read workspace tickets/comments                    | Yes                            | Yes                                                                      | Yes    |
| Create tickets / add comments on nonclosed tickets | Yes                            | Yes                                                                      | No     |
| Change status                                      | Any nonclosed workspace ticket | Currently assigned while open/in_progress; Resolved status is Admin-only | No     |
| Change priority / assignee                         | Any nonclosed workspace ticket | Own or unassigned tickets                                                | No     |
| Manage members / reset another member's password   | Yes, own organization          | No                                                                       | No     |
| Change a closed ticket                             | No                             | No                                                                       | No     |

**PDF difference:** the original PDF permits Agents to update status, priority and assignee on their own OR unassigned tickets. Your latest instruction restricts status to the current assignee or Admin. This update follows that newer instruction. It is intentionally stricter for unassigned status changes and is marked in the README rather than claimed as exact conformance to that PDF row. Viewer read access and organization isolation remain as required. The change does not restrict Agents to seeing only assigned tickets: their dashboard starts there, and All tickets still shows their organization's inbox.

## One ZIP to install on Windows

Save `SliqDesk_Member_Access_Update.zip` into Downloads. Use **Terminal 1: VS Code PowerShell**. Stop a running host Vite watcher before applying the source update. Docker Desktop can stay running.

```powershell
$sliqAccessUpdate = Join-Path $HOME 'Downloads\SliqDesk_Member_Access_Update'

Expand-Archive -LiteralPath "$HOME\Downloads\SliqDesk_Member_Access_Update.zip" -DestinationPath $sliqAccessUpdate -Force

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$sliqAccessUpdate\Apply-Member-Access-Update.ps1" -ProjectPath 'C:\Users\sanjeev\Downloads\Sliqdesk\SliqDesk---Team-creates-and-works-on-tickets'
```

The installer is inside this ZIP; no separate `.ps1` download is required. It stays outside the project, validates payload paths/hashes and backs up every existing file before replacing any. The backup directory is printed. It does not automatically rebuild/start containers. If it reports an error, stop before the rebuild.

After successful installation, in **Terminal 1 at the project root**:

```powershell
Set-Location 'C:\Users\sanjeev\Downloads\Sliqdesk\SliqDesk---Team-creates-and-works-on-tickets'
node .\scripts\check-project.mjs
docker compose up --build -d --no-deps --force-recreate --wait api worker client
docker compose ps -a
```

The existing database must already be running. Only API/worker/client are rebuilt/recreated by this command; setup/seed is not rerun. Open [http://localhost:8080](http://localhost:8080) and hard-refresh if needed. The updated page has Dashboard navigation and **Try demo accounts** instead of the old always-visible selector. Backend Swagger is available through [http://localhost:8080/api/docs/](http://localhost:8080/api/docs/).

## Optional recovery for an existing password mismatch

**Normal flow:** enter the initial password once when adding a member; the member can immediately log in with it. No activation or second password setup is required. Skip every reset step below when the original credentials work. The following steps are optional recovery for an existing mismatch.

1. Log in as `admin@sandeep.test` using your existing Admin password. Your Admin password is unchanged.
2. Open **Team members**. Click the key icon **Reset password for Rahul Sharma**.
3. Set New password and Confirm new password to `SliqDesk123!`, then click **Reset password**. Expect a success message.
4. Repeat for **Priya Singh**. Existing sessions for those two members are revoked; their IDs, roles, company and ticket assignments are retained.
5. Open an independent private browser window at the application URL. Manually log in as `agent@sandeep.test` / `SliqDesk123!` without selecting demo credentials. Expect **Agent dashboard** and assigned tickets.
6. Log out in that private window, then log in as `viewer@sandeep.test` / `SliqDesk123!`. Expect **Viewer dashboard**, readable tickets/comments, and no create/edit/member controls.

The normal Admin profile and private member profile are independent. Ordinary tabs share cookies, and private windows in the same private session share cookies with each other. Use logout before switching roles within one profile.

## Same recovery using Swagger

Use normal-profile Swagger while logged in as Admin. Verify **GET /auth/me** returns role admin. Execute **PATCH /members/{id}/password** for each real member ID:

| Member         | ID from your response                  |
| -------------- | -------------------------------------- |
| Rahul / Agent  | `95f2845e-dd46-465c-bee0-559c6dcd00ec` |
| Priya / Viewer | `66f0b835-2596-470b-b16a-dafa50efc988` |

Body:

```json
{
  "password": "SliqDesk123!"
}
```

Expect **204**, with no response body. Use either the UI reset OR Swagger reset; both call the same endpoint. The supplied IDs belong to the existing Sandeep Workspace (`86944bee-09df-4cc9-bdb8-af50b16ebc30`); do not substitute demo IDs.

In the private browser's Swagger, execute **POST /auth/login** using Rahul's exact email/new password. Expect 200 and role agent. **GET /auth/me** must also return agent. Later log out there and repeat for Priya, expecting viewer. A successful Agent/Viewer login never grants member-management access: **GET /members** should return 403 for both.

## Verify status permissions in the UI and Swagger

As Admin, create a Medium ticket assigned to Rahul. In Rahul's private browser, open it and change Open to In progress. Save should succeed; the Admin view should update live.

Create another ticket assigned to the Admin: Rahul can read/comment but its property controls are disabled, and a direct status PATCH as Rahul returns 403. Priya can read both tickets but cannot update either; direct Viewer writes return 403.

For an unassigned ticket, Rahul's Status is disabled but Assignee remains available. Select Rahul and save first; Status then becomes enabled. A direct PATCH with both `assigneeId` and a changed `status` while the ticket is still unassigned returns 403 `STATUS_FORBIDDEN`. A separate claim followed by a status update succeeds. Closed-ticket and valid-transition restrictions still apply to Admins and Agents.

## Checks and evidence

The updated source passed:

- **59 backend tests**, including member login/reset, hash storage, session and SSE revocation, tenant/role denial and status ownership checks.
- **32 client tests**, including ordinary Agent/Viewer login, password-manager autofill, explicit demo fill, three dashboards, password reset and claim-before-status controls.
- Backend/client TypeScript, ESLint and formatting checks; OpenAPI validation; both production builds.
- Ten HTTP checks for built client assets with a PostgreSQL-backed API, and ten through a running Vite proxy.

React tests use jsdom and response/event fixtures. HTTP tests use real PostgreSQL and API/cookie/SSE behavior. The updated Docker images and human-visible screens still need the target-machine checks above. A clean-clone run, actual Git history/secret review and recruiter submission remain pending.

For local code checks use **Terminal 2** at the root: `npm.cmd run check`, then `npm.cmd run build`, with dependencies and the backend test database available. Dependency versions did not change in this update. Backend tests use isolated schemas and do not clear your public application data.

The cumulative update is now `SliqDesk_Ticket_Workflow_Update.zip`; follow `TICKET_WORKFLOW_UPDATE.md` for the latest installer commands. It includes this member-access functionality, overdue-first lists, and Admin-only transitions out of Resolved. Startup adds an inbox ordering index without deleting ticket data.
