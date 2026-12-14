# Go-live checklist (tracker v2)

For the reviewer and whoever deploys. The feature walkthrough is in [tracker-v2-walkthrough.md](tracker-v2-walkthrough.md).

## How day one works

1. **Super Admin signs in** with **Super Admin sign-in** on the login page: no company to choose, because it's the joint fabrIQ × MTV view (account from `ADMIN_EMAIL`). Its sidebar starts hidden for the shared screen (toggle top-left). A **Getting started** card on the dashboard shows the steps and disappears once they're done:
   - **Projects & leads:** add every company project. Only the Super Admin can add projects.
2. **Share the link.** Each person clicks **Create an account**, picks fabrIQ or MEIL Tech Ventures and signs up with their work email and a password.
3. **First sign-in:** a "Tell us about you" form: name, company, manager's email, and the projects they work on or lead. No phone number: people are reached on the work email they signed up with. Nobody reaches the dashboard without it. A manager who hasn't joined yet is linked by email when they do.
4. **Then they work:** add tasks for themselves (or ask someone), share a task, park it for later, plan My day. Managers see their reportees under **My team**; leads see their projects; the Super Admin sees everything, including the People directory.
6. **The Super Admin is the company-wide view** (screen-shared). It can't create, assign or share tasks, and it has no "Your asks". It still adds projects, manages logins and passwords, exports reports, and can archive or park tasks. The server enforces this; `SUPER_ADMIN_TASKS=true` turns the old behaviour back on, but only the original test suites use it.
5. **Forgotten password:** the Super Admin resets it under Access & logins. There's no email reset (no email service).

Existing accounts on the live database get the "Tell us about you" form at their next sign-in. Their tasks stay linked to them.

## Before deploying (required)

| What | Why |
| --- | --- |
| `COMPANY_DOMAINS=fabriq:fabriq.one;mtv:meiltechventures.com` in Vercel | In production **sign-up stays closed until this is set**, so outsiders can't create accounts. It also checks the email domain at sign-in, so any existing account whose email isn't on these domains can no longer sign in. Check the live users list first. |
| Confirm who is Super Admin | Every account with the admin role is a Super Admin. Disable or change any extra ones under Access & logins. |
| Database backup | `npm run backup` before the first deploy. On first start, migrations v10–v12 add profile fields, project members, shared tasks and parking. They only add things and never delete data. |
| Hosting plan | The README notes that **Vercel Hobby is for personal, non-commercial use**. For about 200 colleagues, move to a plan or host whose terms allow company use. Check Neon's free-tier compute and storage limits as well: the dashboard refreshes every minute for everyone signed in. |

## What was checked (13 Dec 2026)

- `npm test`: **91 pass** (`tests/super-admin.test.js` covers the Super Admin rule). Includes `tests/scale.test.js`: 200 people sign up from **one office network**, fill in profiles (10 managers, 25 projects, duplicate names) and 3,000 tasks are added. Dashboards load in 60–160 ms, and each person sees only what they should.
- Browser (Playwright, Edge): **33 pass**. Includes `e2e/handover.spec.js`, which runs the full day-one flow above from start to finish against a server with the Super Admin rule on. It also covers phones, tablets and notches.
- `npm audit`: **0 vulnerabilities**. Patch updates to body-parser, zod, qs, dompurify, ip-address and vite.
- **Rate limits for a shared office IP:** wrong passwords are counted per account, so one person's typos can't lock out the office. The per-network ceilings are higher (300 failed sign-ins per 15 min, 1,000 sign-ups per hour).

## Known limits / later

- No email notifications or self-service password reset (needs an email service).
- More than one admin account is possible. "Exactly one Super Admin" is a convention, not enforced.
- Super Admins can still permanently delete a task (Vidhan's original feature, recorded in the activity log). Everyone else can only archive or park.
