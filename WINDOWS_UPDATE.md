# Current Windows update

Use `SliqDesk_Ticket_Workflow_Update.zip`; it includes its own installer, manifest and payload. Follow [TICKET_WORKFLOW_UPDATE.md](TICKET_WORKFLOW_UPDATE.md) for the exact Terminal 1 extraction/install commands, Docker rebuild, status/overdue checks and normal member creation/login flow.

This ZIP includes the preceding member-access changes, so no separate earlier ZIP is needed. Private environment settings and all existing account/ticket data are retained. No passwords are reset automatically and no seed job is run. API initialization adds an inbox ordering index automatically.

After installation, with the existing database running, use Terminal 1 at the root:

```powershell
Set-Location 'C:\Users\sanjeev\Downloads\Sliqdesk\SliqDesk---Team-creates-and-works-on-tickets'
docker compose up --build -d --no-deps --force-recreate --wait api worker client
```

Open [http://localhost:8080](http://localhost:8080). Newly added members log in immediately with the initial password chosen at creation. Optional Admin password reset is only for recovery. Confirm resolved status is Admin-controlled and matching overdue rows are highlighted and prioritized.
