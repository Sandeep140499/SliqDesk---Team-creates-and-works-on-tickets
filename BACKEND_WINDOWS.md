# Complete the backend in your existing VS Code project

This update is provided as full readable files, with no ZIP. `SliqDesk_Backend_Full_Code.md` contains each complete source file under its destination path. `Apply-SliqDesk-Backend.ps1` contains the same files as readable single-quoted PowerShell strings and can apply them automatically. Your existing `client/` directory is untouched.

The update finishes demo seeding, lint/format configuration, Swagger/client-support endpoints, tests, README status/AI notes and backend Docker configuration. Existing credential/session formats and database volume names are preserved.

## Apply the files

Stop API and worker terminals with Ctrl+C before copying. For manual application, copy whole files from the guide to the matching paths. If replacing `package.json` manually, run `npm.cmd install` inside backend to update your lock file.

For automatic application, save the readable `Apply-SliqDesk-Backend.ps1` file into Downloads. From PowerShell:

```powershell
$sliqBackendScript = Join-Path $HOME 'Downloads\Apply-SliqDesk-Backend.ps1'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File $sliqBackendScript -ProjectPath 'C:\Users\sanjeev\Downloads\Sliqdesk\SliqDesk---Team-creates-and-works-on-tickets'
```

The script validates and stages all embedded files, backs up every overwritten file before replacing any, retains existing `.env` files and creates missing environment files from examples. Backups and a file manifest are stored under `.sliqdesk-backups`. It does not install packages, run SQL, delete existing files or modify the client. The root README/package/Compose files are updated for this backend stage; their previous versions are backed up too. Windows PowerShell execution still needs local verification; the embedded source payload is checked separately.

## Verify in VS Code

Start Docker Desktop. From the backend terminal:

```powershell
Set-Location 'C:\Users\sanjeev\Downloads\Sliqdesk\SliqDesk---Team-creates-and-works-on-tickets\backend'
docker compose -f ..\compose.yaml up -d --wait db
npm.cmd install
npm.cmd run setup
npm.cmd run check
npm.cmd run build
npm.cmd run check:db
```

Expected: demo organizations are created once, **53 backend tests pass**, lint/type/format/OpenAPI checks pass, and the production build succeeds. Later setup runs print `existing`; existing demo edits and your own accounts remain. If you manually formatted files differently, use `npm.cmd run format` before `check`.

Your previous local result was 45 tests. This stage adds four dashboard/client-contract tests and four seed tests. If the result remains 45, the two new test files have not been applied. If a command reports an error, fix that first before running the remaining startup commands.

## Run API and worker locally

Terminal 1 inside backend:

```powershell
npm.cmd run dev
```

Terminal 2:

```powershell
Set-Location 'C:\Users\sanjeev\Downloads\Sliqdesk\SliqDesk---Team-creates-and-works-on-tickets\backend'
npm.cmd run worker
```

Open http://localhost:3001/api/docs/. Log in as `admin@acme.test` with `SliqDesk123!`. Your existing `sandeep@sliqdesk.test` account also remains available with its existing password.

| Organization | Admin            | Agent            | Viewer            |
| ------------ | ---------------- | ---------------- | ----------------- |
| Acme Studio  | admin@acme.test  | agent@acme.test  | viewer@acme.test  |
| Orbit Labs   | admin@orbit.test | agent@orbit.test | viewer@orbit.test |

All six demo passwords are `SliqDesk123!`. Each organization has six sample tickets. Select demo identities in Postman by changing the collection email/password variables; use separate browser profiles/private windows for independent Swagger logins.

Check dashboard counts, list/detail/comment responses, members and recent events in Swagger. Create an unanswered high-priority ticket; after the configured target plus polling delay, confirm `overdue: true` and an alert in `/events/recent`. A timely Admin/Agent comment prevents a breach. Agents cannot update tickets assigned to another member; Viewers cannot write; Orbit users cannot read an Acme ticket.

## Check backend Docker startup

Stop local API/worker terminals to release port 3001. From the project root:

```powershell
Set-Location 'C:\Users\sanjeev\Downloads\Sliqdesk\SliqDesk---Team-creates-and-works-on-tickets'
docker compose config --quiet
docker compose up --build -d --wait
docker compose ps -a
docker compose logs --tail 60 setup api worker
```

Expected: database and API healthy, worker running, setup exited with code 0. Swagger remains http://localhost:3001/api/docs/. This stage starts backend services only. The later client stage adds React to the default Compose configuration, followed by the assignment's fresh-clone full-stack check.

Existing Docker volumes are retained when using the same project directory. Keep the volume key `sliqdesk-postgres`; do not use `down -v` when keeping data. If other local programs use a port, change the corresponding host-port setting in the root `.env` and keep local backend connection settings consistent.

## Backend completion evidence

Source/type/lint/format/OpenAPI/build checks and PostgreSQL tests verify code behavior. Actual Docker builds/startup and PowerShell execution cannot be claimed from those tests and must be checked locally. Keep the README's implementation-status table accurate. The client, full-stack clean-clone test, repository/history review and recruiter submission remain separate stages.
