# Task tracker v2: gaps and project-lead logic

Notes from extending Vidhan's tracker into a fabrIQ × MTV task tracker (branch `himanshi/tracker-v2`).
Last updated 11 Dec 2026.

---

## 1. Why there are gaps at all

The tracker started as an **HR office-setup checklist**. It was built from `fabriq-setup-tracker.html`, and
the 11 sample tasks are things like pantry, badges, parking and attendance; the page heading is still
"Let's get set up." It was designed for:

- **one HR admin** who creates and assigns every task,
- **viewers** (management) who read progress and download reports,
- later, **assignees** who can tick off their own items.

In a checklist, "people" are just names written next to an item, "workstreams" are sections of the
checklist, and "departments" (HR, IT, Admin) are kinds of setup work. That was the right design for that
job. The gaps appear because we're now using it for something bigger: everyday work across two companies,
with projects, leads, dependencies and individual dashboards.

---

## 2. The gaps

Status: ✅ done · 🟡 partly done · ⬜ not started · ❓ needs a decision

| # | Gap | Why it's like this | What it blocks | Status and plan |
|---|-----|--------------------|----------------|-----------------|
| 1 | **People and logins are two separate lists.** Tasks are given to "people" (a list of names); people sign in with "logins". Originally only assignee logins were linked to a person. | A checklist only needed names. Logins came later, and only assignees needed to be "someone". | Without a link there's no "my tasks", and the person can't lead a project or add a dependency. | 🟡 HR can now link **any** login to a person (Manage access → "This is"). Still to do: make the link required, so every employee is exactly one login ↔ one person. |
| 2 | **Nobody reports to anyone.** No reporting-manager field. | HR owned the whole list, so there was no team structure to record. | A manager's "my team" view; the daily to-do list highlighted to the manager. | ⬜ Add a reporting manager to each person (HR sets it). |
| 3 | **Projects were only a text label on each task** (the "workstream" field): no lead, no members, no dates; a typo made a second project. | Workstreams were section headings on a checklist. | Project leads, project views, reliable project filters. | 🟡 Projects are now real records. Old workstreams were converted, and names differing only in case or spacing were merged. People choose the projects they lead (section 3). Still to do: project members and project start/end dates. |
| 4 | **Department belongs to the task, not the person.** | Departments were categories of setup work (HR / IT / Admin), not teams. | "Which department is Priya in?"; filtering people by department. | ⬜ Add a department to each person; keep it on tasks too. |
| 5 | **Company is only on logins, and almost everyone sees both companies' tasks.** | Company didn't exist before this branch; it was added to logins for the branding. | Whether MTV staff should see fabrIQ work, and the other way round. | ❓ Shared view, or each company sees only its own work (Super Admin sees both)? |
| 6 | **Roles don't fit the brief.** Viewer = read everything; Assignee = status and notes only; HR admin = everything. | Built around one admin doing all the assigning. | "Anyone can assign a task to anyone"; Employee / Manager / Super Admin. | 🟡 Project leads, then assign-to-anyone (section 4) are done. Still to do: Super Admin and a reporting manager. |
| 7 | **The individual dashboard is thin.** You see your task list and "waiting on you"; no projects, co-workers or upcoming due dates. | The dashboard was built for HR looking at everything. | The goal of focusing on individual dashboards. | ⬜ Build "My dashboard" once 1, 2 and 4 are in place. |
| 8 | **No "Dependent on others" status.** | Not in the original four statuses. | Matching the status list in the brief. | ⬜ Add it, and set it automatically when a dependency is added. |
| 9 | **HR can still delete tasks.** | Normal for a checklist owner. | The no-deletion rule. | ⬜ Remove delete; archive only. |
| 10 | **No email notifications.** | Out of scope for the original. | "Waiting on you", overdue and digest emails. | ⬜ Later step. |

---

## 3. Project leads: the lead is the admin of their project

**Decided 11 Dec 2026.** HR doesn't assign project managers. **People choose which projects they lead**,
and a lead is the admin for that project.

### How someone becomes a lead

1. Their login must be **linked to a person** (gap 1). HR does this once, in Manage access → "This is".
2. They open **Project leads** and either:
   - click **I lead this** on an existing project, or
   - **start a new project**, which makes them its lead straight away.
3. They stop by clicking **Step down**. HR can also remove any lead.

### What people see (decided 12 Dec 2026)

Only HR admins see everyone's tasks in one list. Everyone else's dashboard, progress and status counts cover **only
their own tasks**. Tasks they've given others appear only under "Your asks". A project lead gets a second tab,
**Projects I lead**, with that project's tasks for everyone working on it and the project's own progress. Their
personal panels (My day, requests, waiting on you) stay on "My tasks".

### What a lead can do

| Action | HR admin | Lead of this project | Person the task is given to | Anyone else |
|---|:---:|:---:|:---:|:---:|
| See the project's tasks | ✅ | ✅ (even if they're an assignee) | own task only | viewers: ✅ read-only · assignees: ❌ |
| Add a task to the project | ✅ | ✅ | ❌ | ❌ |
| Edit any field of a task (title, dates, priority, notes, department) | ✅ | ✅ | ❌ | ❌ |
| Assign or reassign a task to anyone | ✅ | ✅ | ❌ | ask only (see section 4) |
| Change status and notes | ✅ | ✅ | ✅ | ❌ |
| Archive and restore | ✅ | ✅ | ❌ | ❌ |
| Add and resolve "waiting on" dependencies | ✅ | ✅ | ✅ | ❌ |
| Move a task to another project | ✅ any project | ✅ only into another project they also lead | ❌ | ❌ |
| Delete a task | ✅ (removed in the no-deletion step) | ❌ | ❌ | ❌ |
| Start a new project | ✅ (also by naming a new project on a task) | ✅ from Project leads, and they lead it | ✅ same | ✅ if linked to a person |
| Remove another lead | ✅ | ❌ (only step down themselves) | ❌ | ❌ |
| Manage accounts, departments and people; see the activity log | ✅ | ❌ | ❌ | ❌ |

In short, a lead has HR-admin powers **inside their project and nowhere else**.

### Rules

- **More than one lead per project is allowed**, since two people often co-own work.
- **A project with no lead** is run by HR only, until someone steps up.
- **Every change is logged.** Becoming a lead, stepping down, removal by HR and starting a project all go
  into the activity log, with who did it and when.
- **Permissions are checked on the server** every time, inside the same database transaction as the change,
  so a lead who just stepped down can't keep editing from an open tab.
- **Leads can't create projects by typing a new name on a task.** They pick from the projects they lead.
  New projects come from Project leads, so every project has a clear starting point.
- A person who leads a project, or is named in a dependency, **can't be removed** from People until that's
  cleared, so the record stays intact.

### Risks to watch

- **Anyone linked can claim any project.** It's logged and HR can undo it. If it gets misused, switch to
  "ask to lead, HR approves."
- **Leads can reassign work to anyone**, including people outside the project. That's intended ("anyone
  can assign to anyone"), but worth watching once real teams are on it.

---

## 4. Assign to anyone: asks, accepting and committed dates

Anyone whose login is linked to a person can give **anyone** a task. It works like an ask:

1. **Sending.** Pick who should do it, and optionally a project and a "needed by" date. Someone who isn't
   HR or the project's lead can't set a status or start date; it starts as *Not started*. A task you give
   yourself, or one with nobody on it, needs no accepting.
2. **Accepting or declining.** The receiver sees it under **Requests for you**. They either **accept** it with
   the date (and optional time) they'll finish by, which becomes the *committed date*, or **decline** with a
   reason. Until they accept, they can't change its status.
3. **The asker's side.** Under **Your asks** they see what's waiting or was declined (with the reason). They
   can change the ask, **send it to someone else** (which starts over as a new ask), or **withdraw** it.
   A withdrawn ask is archived, never deleted. Once it's accepted, it belongs to the receiver and the project.
4. **Moving a committed date.** Only the receiver or the project's leads/HR can move it, and **always with a
   reason**. Every move is counted ("Moved 2×" on the row) and kept in the task's history, which also notes
   whether it was already overdue. Overdue tasks show an "Overdue · move date" link, and the receiver gets a
   **Past the date you committed to** list.
5. **HR and leads** reassigning a task also sends it to the new person to accept. Changing an accepted
   task's due date in the editor asks for the same reason.

Rules worth knowing:
- HR's assignments now wait for the person to accept too, so tasks HR gives out show "Awaiting …" until then.
- Only HR can start a project by typing a new name; everyone else picks an existing project, or no project.
  Tasks with no project are grouped as "No project".
- Not done yet: email or notification when you get an ask (people see it when they open the tracker), and a
  limit on how many times a date can move.

## 5. Already done on this branch

- Joint fabrIQ × MTV login. People pick their company, their work email is checked against it, and each
  company's workspace uses its own colours.
- Person-wise view (People | Projects switch), and a project filter that combines with the department tabs.
- "Waiting on" dependencies with reasons, a "waiting on you" panel, and resolving without deleting.
- Projects as records, project leads (section 3), and any login can be linked to a person.
- Assign to anyone with accept/decline, committed dates and time, and counted date changes with reasons (section 4).
- "Dependent on others" status. It's set by itself when someone adds who a task is waiting on, and goes back to the
  previous status once the last one is resolved. It can't be picked by hand without saying who (picking it opens the
  "waiting on" dialog). If someone moves the task on by hand while waiting (e.g. to Done), resolving later leaves it alone.
  Open tasks that were already waiting on someone were switched to it when the database upgraded.
- Daily to-do list ("My day"). Each person picks which of their own accepted, open tasks they're doing today, from
  suggestions (overdue, due today, in progress first) or the sun button on the row. They see a "N of M done" count.
  Their project leads and HR see a "Today" badge on those rows and "Today · done/picked" on the person's heading.
  Nobody picks for someone else. Picks are kept per day (in IST) and logged. Not done yet: carrying over yesterday's
  unfinished picks, and a manager's "who hasn't planned today" view.
