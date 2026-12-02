# Current ticket-workflow verification

2 December 2026. Cumulative source includes role dashboards/login handling, optional Admin recovery, current-assignee status checks, Admin-only transitions out of Resolved, and overdue-first highlighted inboxes.

- **59 backend tests passed**, zero failures: status ownership/resolution lock, closed immutability, overdue order before pagination, tenant/filter isolation and all previous authentication/member/SLA coverage.
- **32 client tests passed**, zero failures: role dashboards, login/autofill, optional reset, post-resolution status locking and overdue row highlighting for all three roles.
- A real PostgreSQL-backed HTTP/React-form integration created an Agent and Viewer through NewMember, then logged each in through Auth with the original initial password. Both correct roles/organizations were returned. No password reset endpoint was called.
- Ten HTTP checks passed against built assets and ten through the running Vite proxy; temporary checker sessions were cleaned up.
- Both TypeScript builds, ESLint and Prettier checks, OpenAPI validation and production bundles passed.

React interaction tests use jsdom; the additional form test uses real HTTP/API/PostgreSQL plus a test cookie jar. This is not a visual browser acceptance claim. Previous Docker startup succeeded on the user's machine, but the new images still require rebuilding and testing there. The Windows installer is packaged with hash/path checks and backups; a payload overlay simulation verifies file integrity and private environment preservation, not Windows execution.

The precise cause of the preexisting member-password mismatch has not been established on the user's machine. Normal member creation requires one initial password and immediate login with that same password. Reset is optional recovery, never a mandatory second initialization.

Latest status restrictions intentionally differ from the original PDF's general Agent-update permission. These differences, clean-checkout Docker acceptance, actual Git/secret-history review and pending submission are documented in the README and `TICKET_WORKFLOW_UPDATE.md`.
