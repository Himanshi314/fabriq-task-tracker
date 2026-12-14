# Tracker v2: walkthrough of every change

Branch `himanshi/tracker-v2`, built on Vidhan's tracker. Nothing of his was removed; everything below is added
on top. **Not committed yet.** All automated tests pass: 81 API tests (`npm test`) and 32 browser tests
(Playwright in Edge).

How to read this: each section says **what you asked for**, **what it does now**, and **where it lives** in the
code. Gaps and the reasons behind them are in [tracker-v2-gaps.md](tracker-v2-gaps.md).

---

## How the app is put together (30-second version)

| Part | Where | What it does |
|---|---|---|
| Server (API) | `server/app.js` | Every rule about who can see or change what is enforced here, so the screens can't be bypassed |
| Database | `server/database.js` | PostgreSQL. Changes are added as numbered **migrations** (v4–v9 are ours), so live data upgrades in place |
| Input checks | `server/validation.js` | What each request must contain (dates, reasons, lengths) |
| Screens | `src/components/*.jsx` | React. `Tracker.jsx` is the main dashboard |
| Look and feel | `src/brand.css` | All our styles, kept apart from Vidhan's `styles.css` |
| Tests | `tests/*.test.js` (API), `e2e/*.spec.js` (browser) | Automatic checks for each rule |

**People vs logins.** The tracker keeps *people* (names tasks are given to) separate from *logins* (accounts
that sign in). A login is linked to one person. Most rules below depend on that link.

---

## 1. Joint fabrIQ × MTV login, each company in its own colours

**You asked:** one login for both companies. People pick their company themselves (not the admin), their work
email is checked against that company, and each company's dashboard uses its own colours.

**Now:**
- The sign-in page has a **Your company** choice (fabrIQ / MEIL Tech Ventures) above the work email. The choice is
  remembered on that device.
- The server checks the email's domain belongs to the chosen company. If someone picks MTV with a fabrIQ email, they
  get a clear error. Allowed domains come from the `COMPANY_DOMAINS` setting (e.g. `fabriq:fabriq.local;mtv:mtv.local`).
- Each sign-in records the company on the login (and in the activity log), so new staff don't need HR to set it.
- After sign-in, the whole workspace takes that company's brand: fabrIQ forest green with Outfit; MTV navy and
  cyan with Sora headings.

**Where:**
- Company choice on the login page: `src/components/Auth.jsx:41`.
- Email check: `emailMatchesCompany` and `companyForEmail` in `server/config.js:42` and `:50`. They're used in the
  login route, `server/app.js:52`.
- Company stored on logins: migration v4, `server/database.js:92`.
- Switching the theme: `src/App.jsx:25` sets `data-company` on the page. The colours are in `src/brand.css`.
- Tests: `tests/company.test.js`.

---

## 2. Person-wise view, with projects, dates, details and a dependency column

**You asked:** see work person by person (project, start and end dates, details), plus a column for who you're
waiting on and why.

**Now:**
- A **People | Projects** switch groups the list by person or by project.
- Each person's heading shows: their projects, overdue count, "Waiting on others · N", "N waiting on them",
  their next due date, "done of total" and a progress bar.
- "Assigned date" is now **Start date**, and the details say "Started:".
- New **Waiting on** column. The person doing a task (or the lead/HR) adds who they're waiting on and why. That person
  sees it in a **Someone is waiting on you** box. When it's sorted, it's **resolved** with a note and kept as
  history. It's never deleted.

**Where:**
- Switch, headings and column: `src/components/Tracker.jsx`. `PersonHeading` is at `:272`, `TaskRow` at `:290`.
- Dependencies dialog: `src/components/Dependencies.jsx`.
- Server routes: `POST /api/tasks/:id/dependencies` (`server/app.js:317`) and `POST /api/dependencies/:id/resolve` (`:341`).
- Table: migration v5, `server/database.js:99`.
- Tests: `tests/dependencies.test.js`, plus the dependency flow in `e2e/edge-cases.spec.js`.

---

## 3. Anyone can assign a task to anyone; accept with a date, or decline with a reason

**You asked:** anyone can give anyone a task. The receiver accepts with a date and time, or declines with a reason.
Once a committed date passes, a reason is needed to move it, and every change is counted.

**Now:**
- Anyone whose login is linked to a person can **give someone a task**. They choose who and, optionally, a
  project and a "needed by" date.
- The receiver sees it under **Requests for you**. They **accept** with the date (and optional time) they'll finish
  by, which becomes the *committed date*, or **decline** with a reason. They can't start work on it before
  accepting.
- The sender sees **Your asks**: waiting or declined, with the reason. They can **send it to someone else** or
  **withdraw** it. A withdrawn ask is archived, not deleted.
- A committed date **only moves with a reason**. Each move is counted ("Moved 2×" on the row) and kept in the
  task's history, which notes if it was already overdue. Overdue tasks get an **Overdue · move date** link. The
  person also gets a **Past the date you committed to** list.
- HR's assignments also wait for the person to accept. Rows show "Awaiting Arjun" or "Declined by Arjun".

**Where:**
- Routes:
  - Creating and editing tasks: `server/app.js:148` and `:173`.
  - Accept: `:229`.
  - Decline: `:241`.
  - Move the date: `:278`.
- Request panels and the move-date dialog: `src/components/Requests.jsx`.
- The "give someone a task" form: `src/components/TaskEditor.jsx`.
- Data: migration v7, `server/database.js:138`. It adds the acceptance fields on tasks and a `task_due_changes`
  history table.
- Tests: `tests/requests.test.js`, plus the accept step in `e2e/assignee.spec.js`.

---

## 4. "Workstream" becomes "Project", with project and department filters

**You asked:** rename workstream to project, and filter by project and/or department.

**Now:**
- Projects are real records with their own leads, not just a text label.
- Existing workstreams were turned into projects automatically. Names that differed only in capitals or spaces
  were merged.
- A **project filter** sits next to the department tabs, and the two combine.
- Tasks with no project are grouped as "No project".
- Reports say "Project".

**Where:**
- Migration v6: `server/database.js:113`.
- Filter: `inScope` in `src/components/Tracker.jsx`.
- Report headers: `server/reports.js`.

---

## 5. Personal daily to-do list, highlighted to the manager

**You asked:** a personal to-do list for the day. Today's picks are highlighted to the manager.

**Now:**
- A **My day** panel. You pick which of your own tasks you're doing today, from suggestions (overdue, due today
  and in progress first) or with the ☀ button on the row.
- It shows "1 of 2 done"; finished picks stay on the list, crossed out.
- Your project lead and HR see a **Today** badge on those rows, and **Today · 1/2** on your person heading.
- Nobody can pick for someone else. Picks are saved per day (Indian time) and logged.

**Where:**
- Panel: `src/components/MyDay.jsx`, shown from `src/components/Tracker.jsx:247`.
- Route: `POST /api/tasks/:id/today` (`server/app.js:254`).
- Table: migration v9, `server/database.js:168`.
- Tests: `tests/today.test.js`, plus the My day steps in `e2e/assignee.spec.js`.

---

## 6. A dashboard per person: their projects, progress, people and due dates

**You asked:** each person gets their own dashboard. Later you added: **only HR admins see everyone's tasks and
progress.**

**Now:**
- Everyone who isn't an HR admin (assignees **and viewers**) gets **My tasks**: only tasks given to them. The
  progress number and status cards count only those.
- Tasks you've given others appear only under **Your asks**, so they don't mix into your list.
- If you lead a project, a second tab, **Projects I lead**, shows that project's tasks for everyone on it, with the
  project's own progress. Your personal panels (My day, requests) stay on My tasks.
- HR admins still see everything.
- The server enforces this. Other people's tasks are never sent to someone who can't see them, so it's not just
  hidden on screen.
- Reports (CSV and PDF) contain every task, so **only HR can download them** now.

**Where:**
- Server filter: the `/api/tracker` route, `server/app.js:96`.
- Reports limited to HR: the reports route in `server/app.js` (`requireAdmin`).
- Tabs: `lens` in `src/components/Tracker.jsx:72`, with the switch at `:244`.
- Tests:
  - API: `tests/assignee.test.js` (linked viewer sees only their person's tasks; reports blocked).
  - API: `tests/api.test.js` (unlinked viewer sees none).
  - Browser: `e2e/assignee.spec.js` (the tabs).

**Still to do:** a fuller "My dashboard" page, with a project-by-project breakdown, the people you work with, and
upcoming dates on a timeline. The person view and the tabs above cover the basics.

---

## 7. No deletion of tasks

**You asked:** tasks are never deleted.

**Now:**
- Everything new archives instead of deleting: withdrawn asks, resolved dependencies and date changes are all
  kept.
- **But Vidhan's original "Delete task" button is still there for HR admins.**

**Still to do:** remove that button and block the delete route (`DELETE /api/tasks/:id`, `server/app.js:297`), so
archive is the only option.

---

## 8. A project manager sees everything on their project

**You asked:** project managers see their whole project. Later you decided **people choose which projects they
lead, and the lead is the admin of that project.**

**Now:**
- Under **Project leads**, anyone linked to a person can start a project (and lead it), say **I lead this** on an
  existing one, or **step down**. HR can remove any lead.
- Within their project, a lead can do what HR can:
  - add, edit and reassign tasks;
  - archive and restore;
  - manage dependencies.
- A lead can only move tasks into other projects they also lead.
- Every lead change is in the activity log.

**Where:**
- Routes: `server/app.js:371`, `:385`, `:397`.
- The permission check is `access()` and `manages()` in `server/app.js`.
- Dialog: `src/components/Projects.jsx`.
- Table: migration v6.
- Tests: `tests/projects.test.js`.
- The full permission table is in section 3 of [tracker-v2-gaps.md](tracker-v2-gaps.md).

---

## 9. Statuses, including "Dependent on others"

**You asked (accepted default):** Not started, In progress, Blocked, Dependent on others, Done.

**Now:**
- **Dependent on others** is set automatically as soon as someone adds who a task is waiting on.
- It goes back to the previous status once the last one is resolved.
- It can't be picked by hand without saying who; picking it opens the "waiting on" box.
- It has its own amber card on the dashboard and a column in the PDF report.

**Where:**
- The status list: `shared/constants.js`.
- The automatic switch: the dependency routes in `server/app.js`.
- Data: migration v8, `server/database.js:156`.
- Tests: `tests/dependencies.test.js`.

---

## 10. Things from the brief that are **not built yet**

| Brief item | Status | What it needs |
|---|---|---|
| Super Admin sees everything | ❌ | A role above HR admin, probably across both companies. Needs gap 5 decided (below) |
| Task aging (days In progress) | ❌ | Record when a task entered In progress, then show "In progress for 6 days" on rows and headings |
| Overdue dashboard and due-change counts | 🟡 | The counts and history exist (section 3). Still needs one page listing everything overdue, grouped by person, with how often each date moved |
| No deletion | 🟡 | Remove Vidhan's delete button and route (section 7) |
| Fuller "My dashboard" | 🟡 | Section 6 covers the basics; the per-project breakdown and timeline are still to do |

---

## 11. What more to change: decisions and improvements

**Decisions only you or maam can make:**
1. **Merge viewer and assignee into one "Employee" role.** After today, a viewer linked to a person can do what an
   assignee does (see own tasks, accept, give tasks). The roles are now nearly identical. The brief's roles were
   Employee / Manager / Super Admin.
2. **Gap 5: do fabrIQ and MTV see each other?** Right now one HR admin sees both companies' tasks, and anyone can
   give a task to anyone in either company.
3. **Reporting manager and department per person.** The tracker doesn't know who reports to whom. Leads are per
   project, not per person.
4. **Linking every login to a person.** Make it required, so nobody signs in to an empty dashboard.

**Improvements worth doing:**
- **Notifications or email** when you get a request, a decline, or someone's waiting on you. Today people only see
  these when they open the tracker.
- **My day carry-over**: offer yesterday's unfinished picks as today's first suggestions, plus a manager view of
  who hasn't planned their day.
- **A limit or flag on date moves**, e.g. highlight any task moved 3 or more times.
- **A wider status column**, so "Dependent on others" isn't cut short on smaller screens.
- **Official MTV logo files**, in place of the recreated one.

---

## Database changes at a glance

| Migration | Adds |
|---|---|
| v4 | Company on each login |
| v5 | `task_dependencies` (who a task waits on, why, resolution) |
| v6 | `projects`, `project_leads`, and a project on each task (workstreams converted) |
| v7 | Accept/decline fields, committed time, date-change count, `task_due_changes` history |
| v8 | "Dependent on others" status, plus the status to return to |
| v9 | `daily_picks` (My day) |

All of these upgrade existing data in place. Nothing is dropped. The server refuses to start against a database
from a newer version, rather than risk damaging it.

## 12. Sign-up, profile and managers (added 13 Dec 2026)

- **Sign up yourself:** "Create an account" on the sign-in page. Company + work email + password (12+ characters). The email must belong to the company picked (`COMPANY_DOMAINS`). On the live site sign-up stays closed until those domains are set. `server/app.js` → `/api/auth/signup`.
- **Profile, once:** after the first sign-in everyone except the Super Admin fills name, phone, company, manager's email, and ticks the projects they work on and lead. Nothing else opens until it's saved; existing accounts are asked once too. Editable later under **My profile**. `src/components/Profile.jsx`, `/api/profile`.
- **One email = one person:** every sign-up is its own person, even if two people share a name. A login the Super Admin already linked to a person keeps that person's tasks.
- **Managers:** anyone whose email someone gave as their manager gets a **My team** tab with those people's tasks and progress. Works even if the manager joins later.
- **Projects:** only the Super Admin (the HR admin role, now labelled Super Admin) adds projects. People pick theirs on the profile; the Projects dialog shows how many work on each.
- **Migration v10:** `users.phone`, `users.manager_email`, `users.profile_done`, table `project_members`.
- **Not yet:** "forgot password" by email (needs an email service; the Super Admin resets it for now), enforcing exactly one Super Admin.

## 13. New look and Super Admin pages (added 13 Dec 2026)

- **Layout** (`src/shell.css`, `Tracker.jsx`): white card sidebar (Dashboard, Projects & leads, People directory; Access & logins, Activity history, Password; Log out), a top bar with search and New task, and a soft canvas of rounded white cards. fabrIQ uses forest green, MTV navy + cyan. No gradients, per both brand guides.
- **Dashboard:** "Hello, name!", four tiles (projects in progress, today's planned tasks done, overdue, due dates moved), a "Finished this week" bar chart (Mon–Sun, days still to come hatched), and the overall progress as a dark card with a gauge. Everything below (My day, Requests, task list) is unchanged.
- **Projects page:** the Super Admin adds the company's projects; each card shows its tasks, who works on it and who leads it.
- **People page (Super Admin):** everyone who signed up with email, phone, company, manager (and whether they've joined), projects, task progress, and who hasn't filled their profile. `/api/people`, `src/components/People.jsx`.
- **Phones and landscape phones** get the old single-column layout with page tabs instead of the sidebar.

## 14. Aging, time used, shared tasks (added 13 Dec 2026)

- **Task aging box** on every dashboard (`Tracker.jsx`, `ageOf`): average age of open tasks, counts in 0–3 / 4–7 / 8–14 / 15+ days (click one to filter the list), and the oldest open task. Age = days since the task's start date, or the day it was added if no start date. Each open task also shows an "Nd old" badge in the same colours. The People directory shows each person's average and oldest age.
- **Start → due with time used** (Super Admin): each row shows start and due dates and a bar of how much of that time has passed (2.5 of 5 days = 50%); red when past due, green when done.
- **Waiting on** now sits to the right of the status, so the name reads right after "Dependent on others" (under the status on tablets).
- **Shared tasks** (migration v11, table `task_partners`): a task given to one person can be worked on together with others ("Working on it together with" in the task form). Everyone on it sees it on their dashboard, can update it and plan it in My day; their managers see it too; the Super Admin sees it under each person, marked "Priya & Arjun". The person it was given to still accepts it.
- **No project:** a task can belong to no project; it shows "No project" in the person view.

## 15. Parked for later (added 13 Dec 2026)

- **Folders:** Active · Done · Archived (not in "My tasks") · **Parked for later**.
- **Park / bring back:** the pause button on a task row (play button to bring it back). Allowed for the people on the task, its project's leads and the Super Admin. Migration v12 adds `tasks.parked_at`, `tasks.parked_by`; routes `POST /api/tasks/:id/park` and `/unpark`, both in the activity log.
- **What parking does:** the task keeps its status and dates, shows a "Parked" badge, and leaves Active. It doesn't count towards progress, overdue or aging, comes off today's My day, and can't be picked for today until it's brought back. Finishing a parked task moves it to Done as usual.

## 16. Super Admin = company-wide view (added 13 Dec 2026)

- The Super Admin account is screen-shared to the company. It **can't create, assign or share tasks**: `POST /api/tasks` and any owner/partner change in `PATCH` return 403. The New task buttons and "Your asks" are hidden for it, and the assignee field is locked when it edits a task.
- Its "My details" saves name and phone only. No person record is created, so nobody can give it tasks.
- It still adds projects, sees everything, manages logins, exports reports, and archives or parks tasks.
- **"Your asks"** (everyone else) is the list of tasks you gave to someone that they haven't accepted yet. They accept with a committed date or decline with a reason; you can withdraw or resend.
- `SUPER_ADMIN_TASKS=true` (config `superAdminTasks`) restores the old behaviour. Only Vidhan's original test suites and port 3002 of the browser-test server use it.

## 17. Company-neutral Super Admin, fabrIQ tagline, no phone (added 14 Dec 2026)

- **Super Admin sign-in** link on the login page: no company picker; sends `company: 'joint'`, which the server accepts only for admin accounts. The Super Admin's workspace uses the joint look (`html[data-company="joint"]`): the fabrIQ × MTV logo pair and a split green/navy strip.
- **Sidebar can be hidden** (toggle top-left of the top bar). It starts hidden for the Super Admin and is remembered per device; the page tabs take over navigation.
- **Every fabrIQ logo carries "An Analog & MEIL JV"** underneath, including the PDF report header and footer.
- **No phone number** anywhere (profile form, People directory). The `users.phone` column stays but is no longer written.
