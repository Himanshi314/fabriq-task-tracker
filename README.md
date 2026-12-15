# fabrIQ Setup Tracker

React + Node.js task tracker based on `fabriq-setup-tracker.html`, with shared PostgreSQL storage, sign-in, HR admin, assignee and viewer access, and activity history. The 11 reference tasks are available in local development. Production starts without tasks or owners and is prepared for a small personal project on Vercel with a free Neon database.

## Features

- Department tabs, completed/total counts, progress dashboard and status filters.
- Workstream lists, search, assignee filters, overdue alerts and missing due-date alerts.
- HR admins create, edit, archive, restore, delete and change task statuses. Viewers read details and export reports.
- Assignees see only the tasks assigned to them and can update just their status and notes.
- Department, workstream, title, status, priority, assigned to, assigned by, assigned date, due date and notes on every task.
- Admins manage departments and the people tasks are assigned to, create accounts, change roles, disable accounts and reset passwords.
- Excel CSV and PDF reports with completion, counts, overdue tasks, department summaries and detailed task tables.
- Shared updates every minute while a tab is visible, and when focused. Hidden tabs pause automatic reads.
- Version checks prevent conflicting edits from silently overwriting each other.
- Database sessions, hashed passwords, CSRF protection, shared login throttling and audit history.
- Installs as an app on Android and iPhone home screens, opening full screen without browser bars and keeping content clear of notches, the Dynamic Island, camera cutouts, the home indicator and Android's gesture bar.

## Run locally

Use Node.js 24 LTS:

```sh
npm ci
npm run setup -- --email=you@example.com
npm run dev
```

Open **http://localhost:5173**. Setup creates a random temporary admin password in `.local-credentials.txt` and settings in `.env`. Both files are excluded from Git. The first sign-in requires a password change. Setup keeps an existing `.env`; edit `ADMIN_EMAIL`/`ADMIN_NAME` before the first launch if needed. Bootstrap settings do not change an account that already exists.

**On this Mac**, a verified official Node 24 runtime is in `.tools`. When `node` is not on your PATH, use:

```sh
sh scripts/local.sh run dev
```

Local development uses **PGlite**, an embedded PostgreSQL database saved in `data/postgres`, with no cloud account or separate database installation. Production uses managed PostgreSQL through `DATABASE_URL`. Tasks are never stored in browser localStorage or Vercel's filesystem.

## Free Vercel deployment

Use **Vercel Hobby** and **Neon Free**, staying within their usage limits. No paid authentication, email service, custom domain, cron job or storage add-on is required. Vercel supplies HTTPS and a `vercel.app` URL. Select free plans without enabling paid trials or upgrades.

Vercel limits Hobby to **personal, non-commercial projects**. For official company use, choose hosting with terms that permit that use. See [Vercel Hobby](https://vercel.com/docs/plans/hobby) and [Neon Free](https://neon.com/docs/introduction/free-tier).

1. Import this repository into your personal Vercel account. Use the **Vite** preset, build command `npm run build`, output directory `dist`, and Node **24.x**. The checked-in `vercel.json` routes `/api/*` to the Node function and serves React.
2. Create a **free Neon PostgreSQL** project near your Vercel function's region. Copy its **pooled** connection string including SSL parameters, or connect Neon Free through Vercel Storage.
3. Add the environment variables below under Vercel **Settings → Environment Variables**. Set `ADMIN_EMAIL` and `ADMIN_NAME` to your HR teammate's details so he is the initial admin. Your developer account does not need an application login. Secrets must not have a `VITE_` prefix. Restrict the production connection to Production; leave previews disconnected or use a separate free database.
4. Deploy using a fresh production database. The first API request creates the schema, the HR/IT/Admin department choices and the initial admin. It creates **zero tasks and zero owners**. Shashi adds the actual owners and work himself. Refresh if the first database wake-up takes a moment.
5. Share the production URL, admin email and temporary password privately with your HR teammate. He signs in, changes the temporary password and manages tasks, owners, departments and any viewer accounts himself. No application account is created for you. For additional accounts, he can use **Manage access** and **Copy login details**; the app does not send emails.
6. Verify `/api/health` returns `{"status":"ok"}` and a viewer can read/export but cannot edit.
7. Once the first admin exists, remove `ADMIN_PASSWORD` from Vercel's environment settings and redeploy. It is only used to bootstrap an empty database.

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Neon pooled PostgreSQL URL. `POSTGRES_URL` is also accepted. |
| `APP_ORIGIN` | Exact public origin, e.g. `https://your-project.vercel.app`, with no route/path. Update it if the domain changes. |
| `ADMIN_EMAIL` | Initial HR admin's email. |
| `ADMIN_NAME` | Initial admin's name. |
| `ADMIN_PASSWORD` | Unique initial password, 12–128 characters. Must change on first sign-in. |
| `APP_TIMEZONE` | `Asia/Kolkata` (default), used for overdue calculations. |
| `SEED_TASKS` | Development only. Production ignores this setting and never imports reference tasks or owners. |

The Vercel handler enforces production configuration and trusts Vercel's proxy. `NODE_ENV`, `HOST`, `PORT` and `LOCAL_DB_PATH` are unnecessary in Vercel. `APP_ORIGIN` must match the hostname being opened. A preview URL with a production origin will reject writes.

If the Neon integration uses a custom variable prefix, copy its URL into `DATABASE_URL`. Never commit the database URL, passwords or login secrets.

To deploy from your local folder without GitHub:

```sh
npx vercel login
npx vercel
# Configure the database and variables in Vercel's dashboard.
npx vercel --prod
```

These commands require your own Vercel login. Building locally does not publish the app.

### Handoff and ownership

The local development account, QA accounts and local task changes do not move to production. A fresh cloud database creates only the admin specified by the production `ADMIN_EMAIL`. No reference tasks or owners are inserted, even when `SEED_TASKS=true` is accidentally copied from development. The reference JSON file and test fixtures are excluded from the production function bundle. Existing database records are preserved, so deploy with a fresh production database; never connect the QA database or import a local test backup.

Before completing the handoff, check the production URL: admin sign-in and password change, task creation/editing, data remaining after refresh/redeployment, and CSV/PDF downloads. Local tests, real PostgreSQL tests and an isolated build with Vercel's Node builder passed; cloud routing, the live database connection and production cookies still need verification after deployment.

Application admin access is separate from hosting ownership. If the Vercel and Neon projects are in your accounts, you retain infrastructure control even without a tracker login. To let your teammate own the project completely, create/deploy it under his personal Vercel and Neon accounts, and ensure he has a copy of the source repository.

## Using the tracker

HR admins manage all departments. The task department **Admin** is a category; the login role **HR admin** determines permissions. The names under **Departments & people** are separate from login accounts, so work can be assigned to someone without an account.

**Assigned to** is the person responsible for doing a task. **Assigned by** is recorded automatically: it is the signed-in admin who chose that person, and it changes when an admin reassigns the task. Tasks assigned before this was tracked show "Not recorded".

To let someone mark their own work as done, create an account with **Assignee** access in **Manage access**. The account is linked to a name under **People**: pick one, or leave the default to reuse or add a name matching the person. Assignees only see active tasks assigned to that name, and can change only the status and notes of those tasks. They cannot add, delete or reassign tasks, download reports, or open settings and the activity log. Every assignee update is recorded in the activity log under their name. Reassigning a task to someone else removes it from their list. A name linked to an assignee account cannot be removed until the account is changed.

Click a title or pencil to edit details, or change status directly in the list. Reports include every active task in the selected department (or all departments); search/status/assignee filters do not limit exports.

Finished tasks move out of the way on their own. When a task's status is set to **Done**, it leaves the active list for the **Done** folder above the task list, and still count towards progress and appear in reports. To reopen a task, change its status from the Done folder; it returns to the active list. Assignees see their own Done folder too. The Done folder is a view of each task's status, so it needs no database changes.

To clear out tasks that are no longer relevant, click the archive icon on a task. It moves to the **Archived** folder above the task list and leaves the active list, progress numbers, alerts and reports, but stays in the database. Archived tasks are read-only; open the folder to view one, restore it to the active list, or delete it permanently. Assignees do not see archived tasks. Archiving and restoring are recorded in the activity log.

New accounts and reset accounts must change their temporary password before opening tasks. Disabling a user, changing roles or changing an assignee's linked name revokes existing sessions. Admins cannot remove their own admin access. Sessions expire after seven days.

### Install on a phone

- **Android (Chrome):** open the tracker, tap the three-dot menu, then **Install app** (or accept the install prompt). It appears in the app drawer and opens full screen like any other app.
- **iPhone/iPad (Safari):** tap **Share**, then **Add to Home Screen**.

The app always loads the live tracker and does not keep tasks on the phone. Without a connection it shows an offline message with a **Try again** button. If Android previously offered only a shortcut, remove that shortcut and install again after this version is deployed.

Used departments and people cannot be removed until their tasks, including archived ones, are reassigned. Deleting a task requires confirmation and records its previous details in the activity log.

## Verification

```sh
npx playwright install chromium
npm run test:local
```

On this Mac, Brave is already available, so run `sh scripts/local.sh run test:local` without installing another browser. The command runs API/report tests, builds the production frontend and runs the browser tests. Results are saved in `playwright-report/index.html`; failed browser checks include screenshots and traces.

API tests exercise PostgreSQL SQL through PGlite. Persistence tests create a temporary database and reopen it to check tasks, accounts, sessions, audit history, transaction rollback, bootstrap behavior and incompatible schema recovery. Browser tests use an isolated in-memory database and cover first sign-in, every task field/status/priority, viewer restrictions, cross-browser changes, department/owner management, activity pagination, clipboard credentials, exports, keyboard focus and dialog dismissal, filters, conflicting edits, failed connections, delayed refreshes, account recovery and layouts at 320, 390, 768 and 1440 pixels. Additional HTTPS scenarios check production CSP, Secure cookies, authenticated refreshes, downloads and cross-origin rejection using a temporary self-signed certificate. An install check asks Chromium, under the production CSP, whether the tracker is installable (the same manifest, icon and service worker checks Android Chrome runs) and confirms the offline page. Safe-area checks emulate iPhone and Android notches, cutouts, home indicators and gesture bars in portrait and landscape, and confirm no control or text sits beneath them while backgrounds still reach the screen edges. The browser test server requires `openssl` and uses local ports 3002 and 3003. These tests never touch your working local database or production database. On other machines, use Playwright Chromium or set `PLAYWRIGHT_EXECUTABLE_PATH` to a Chromium binary.

For the expanded device simulation:

```sh
npx playwright install chromium webkit
npm run test:devices
```

The separate device suite checks 25 layouts from 280 to 2560 pixels using Chromium and Safari's WebKit engine. It covers Android phones, iPhones, iPads, portrait/landscape, tablet split views, laptops, wide monitors and both sides of CSS breakpoints. Each layout exercises login, the first-password screen, creating/editing tasks, department/owner management, account forms, activity details, password validation and viewer details. It checks 200-character task titles, 80-character catalog/workstream names, long links, touch target sizes, input text sizes, horizontal overflow and short dialog viewports. Reports and screenshots are saved under `playwright-report/devices` and `test-results/devices`.

The layout uses larger touch controls, 16px mobile input text, wrapping task cards and scrollable dialogs. Device emulation tests layout and browser behavior; it does not simulate a physical on-screen keyboard or prove compatibility with every browser version. Optional Firefox projects can be enabled with `TEST_FIREFOX=true npm run test:devices` after installing Firefox through Playwright. Firefox automation is currently blocked on this Mac by the [macOS 27 application-data access issue](https://github.com/microsoft/playwright/issues/42768); it is not counted as a passed check.

For the optional simulation with a native local PostgreSQL server:

```sh
npm install --prefix .tools/qa-postgres embedded-postgres@17.10.0-beta.17
npm run test:postgres
```

This starts a disposable PostgreSQL 17 cluster on localhost, reruns the API and browser workflows through the same `pg` connection pool used in production, then removes the cluster. Each fixture gets its own schema. Tests reject a database URL unless it targets the local `fabriq_qa` database. Concurrent cold starts, migrations, bootstrap, row locks, and serverless initialization recovery run here; those two server-specific tests are skipped in the ordinary PGlite run.

To check Vercel routing and the function bundle without publishing:

```sh
npm install --prefix .tools/qa-vercel @vercel/node @vercel/routing-utils
npm run test:vercel
```

The check uses Vercel's routing parser and Node builder in a temporary folder, verifies API/SPA/asset routes, Node 24 and required server modules, and excludes reference data, secrets, databases and test files. It does not create a Vercel deployment. Both optional QA tool installations stay inside the ignored `.tools` folder and are not application dependencies. On this Mac they are already installed; use `sh scripts/local.sh run test:postgres` or `sh scripts/local.sh run test:vercel`.

### Simulation results — 30 September 2026

| Verification | Result |
| --- | --- |
| PGlite API, reports, persistence, configuration and operator workflows | 43 passed; the two native-server checks run separately below |
| Native PostgreSQL API, production cookies, startup concurrency and serverless recovery | 36 passed |
| Browser scenarios on both PGlite and native PostgreSQL, including HTTPS | 23 passed on each database |
| Expanded responsive device workflows in Chromium and WebKit, 280–2560px | 25 passed |
| Production frontend and Vercel Node 24 function bundle | Passed |
| Runtime and development dependency audit | No known vulnerabilities reported |

The simulations include 40 simultaneous task creations, 15 conflicting edits against one task version, 15 concurrent readers, six concurrent database cold starts with zero reference tasks/owners and one initial admin, session revocation, password reset/recovery, CSRF/origin checks, date and field boundaries, 10,000-character notes, audit pagination, failed connections, exports, and the supplied branding. The working local database is not used by any test. Local simulation cannot verify the eventual Vercel domain, managed database TLS or actual deployment settings; finish those checks on the live URL before handing over access.

### Try it yourself locally

The app runs at **http://localhost:5173** with data saved in `data/postgres`. No Vercel or Neon account is needed for local testing. If the server is stopped, run `npm run dev` (or `sh scripts/local.sh run dev` on this Mac).

1. Sign in using your local admin account. Initial details are in `.local-credentials.txt`; after changing the temporary password, use the new password you chose.
2. Add a test task with a department, workstream, assignee, dates and notes. Edit it, change its status in the list, and check that progress and counts update.
3. Try department tabs, search, assignee/status filters, overdue tasks and missing due dates. Download both Excel CSV and PDF reports and open the files.
4. In **Departments & people**, add a trial department and person, then assign them to a task. Mark a task **Done** and find it under **Done**. Archive a task, find it under **Archived**, and restore it. In **Activity log**, check that your changes appear.
5. In **Manage access**, create a viewer account with a unique test email. Open a private/incognito browser window at the same localhost URL, sign in as that viewer and change its temporary password. Confirm it can see details and download reports, and has no task-editing or account-management controls.
6. Update a task as admin, then refresh the viewer's task list to see the shared change. Close/reopen the browser, or stop and restart the dev server, and verify your data remains.
7. Delete your trial tasks, remove unused trial departments/people, and disable the viewer account when finished.

Deploy after your local review. Use Shashi's email and name for the production bootstrap admin; he will control tasks, assignments and access to other accounts. Your local login and trial data are independent of production.

## Recovery and backups

Admins can reset other accounts under **Manage access**. If all admins are locked out, an operator with database access can generate a temporary password:

```sh
npm run user:reset -- you@example.com
```

For a cloud account, set the production `DATABASE_URL` in your local `.env` first. The command revokes that account's sessions and requires a password change.

```sh
npm run backup
```

Backups in `backups/` contain every table: accounts, people, departments, projects and owners, tasks, sharing, waiting-on links, due-date history, daily picks and activity. Keep them private: they include account password hashes. Sessions and rate counters are excluded. For full cloud recovery, use PostgreSQL `pg_dump`/`pg_restore` or Neon recovery tools; free-plan retention is limited. Only one process can open the local PGlite data folder, so stop the dev server before running local operator commands.

## Files

- `src/`: React UI.
- `shared/`: statuses, priorities and summary calculations.
- `server/`: Express API, PostgreSQL adapter, authentication, validation and exports.
- `api/index.js`: Vercel serverless entrypoint.
- `scripts/`: setup, recovery, backups and the isolated browser-test server.
- `public/`: logo, favicon, app icons, `manifest.webmanifest` and the `sw.js` service worker that make the tracker installable.
- `server/seed.json`: reference tasks for local development; excluded from production.
- `vercel.json`: frontend/API routing and response security headers.

The supplied HTML remains unchanged. Edits previously saved only in that HTML's localStorage are not imported automatically. PDF exports use standard Latin fonts; CSV preserves Unicode text.
