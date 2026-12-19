import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';

export const now = () => new Date().toISOString();
export const transaction = (db, fn) => db.transaction(fn);

// The same PostgreSQL dialect runs locally in PGlite and on Vercel in managed Postgres.
export async function openDatabase(config = {}) {
  let driver;
  const local = !config.databaseUrl;
  if (config.production && local) throw new Error('DATABASE_URL is required in production. Connect PostgreSQL in Vercel Storage.');
  if (local) {
    const { PGlite } = await import('@electric-sql/pglite');
    if (config.localDbPath && config.localDbPath !== 'memory://') mkdirSync(path.dirname(config.localDbPath), { recursive: true });
    driver = new PGlite(config.localDbPath || 'memory://');
    await driver.waitReady;
  } else {
    driver = new pg.Pool({ connectionString: config.databaseUrl, max: 3, idleTimeoutMillis: 10000, connectionTimeoutMillis: 10000 });
    driver.on('error', (error) => console.error('PostgreSQL connection error:', error.message));
  }
  const scope = new AsyncLocalStorage();
  const query = async (sql, params = []) => {
    const client = scope.getStore() || driver;
    let index = 0;
    return client.query(sql.replace(/\?/g, () => `$${++index}`), params);
  };
  const db = {
    local,
    prepare(sql) {
      return {
        all: async (...params) => (await query(sql, params)).rows,
        get: async (...params) => (await query(sql, params)).rows[0],
        run: async (...params) => query(sql, params),
      };
    },
    async exec(sql) {
      const client = scope.getStore() || driver;
      return local ? client.exec(sql) : client.query(sql);
    },
    async transaction(fn) {
      if (scope.getStore()) return fn();
      if (local) return driver.transaction((client) => scope.run(client, fn));
      const client = await driver.connect();
      try {
        await client.query('BEGIN');
        const result = await scope.run(client, fn);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally { client.release(); }
    },
    close: async () => local ? driver.close() : driver.end(),
  };
  try { await migrate(db, !config.production && config.seedTasks !== false, !config.production); }
  catch (error) { await db.close(); throw error; }
  return db;
}

async function migrate(db, seedTasks, seedOwner) {
  await db.transaction(async () => {
    // Serialize concurrent cold starts before creating or seeding any tables.
    if (!db.local) await db.prepare('SELECT pg_advisory_xact_lock(734801)').get();
    await db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)');
    const version = (await db.prepare('SELECT max(version) AS version FROM schema_migrations').get()).version || 0;
    if (version > 21) throw new Error('This database was created by a newer app version.');
    if (version < 1) await createSchema(db, seedTasks, seedOwner);
    if (version < 2) {
      // Assignees sign in to update only the tasks of the owner their account is linked to.
      await db.exec(`
        ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
        ALTER TABLE users ADD CONSTRAINT users_role_check CHECK(role IN ('admin','viewer','assignee'));
        ALTER TABLE users ADD COLUMN owner_id TEXT REFERENCES owners(id);
        ALTER TABLE users ADD CONSTRAINT users_assignee_owner CHECK(role <> 'assignee' OR owner_id IS NOT NULL);
        CREATE INDEX users_owner ON users(owner_id);
        INSERT INTO schema_migrations (version) VALUES (2);
      `);
    }
    if (version < 3) {
      // Records who gave each task to its current assignee, and keeps archived tasks out of the active list.
      await db.exec(`
        ALTER TABLE tasks ADD COLUMN assigned_by TEXT REFERENCES users(id);
        ALTER TABLE tasks ADD COLUMN archived_at TEXT;
        ALTER TABLE tasks ADD COLUMN archived_by TEXT REFERENCES users(id);
        INSERT INTO schema_migrations (version) VALUES (3);
      `);
    }
    if (version < 4) {
      // Each account belongs to fabrIQ or MEIL Tech Ventures; the workspace takes that company's brand.
      await db.exec(`
        ALTER TABLE users ADD COLUMN company TEXT NOT NULL DEFAULT 'fabriq' CHECK(company IN ('fabriq','mtv'));
        INSERT INTO schema_migrations (version) VALUES (4);
      `);
    }
    if (version < 5) {
      // A task's person can record who they are waiting on and why. Dependencies are resolved, never deleted.
      await db.exec(`
        CREATE TABLE task_dependencies (
          id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
          waiting_on TEXT NOT NULL REFERENCES owners(id), reason TEXT NOT NULL,
          created_by TEXT REFERENCES users(id), created_at TEXT NOT NULL,
          resolved_at TEXT, resolved_by TEXT REFERENCES users(id), resolution TEXT NOT NULL DEFAULT ''
        );
        CREATE INDEX task_dependencies_task ON task_dependencies(task_id);
        CREATE INDEX task_dependencies_waiting_on ON task_dependencies(waiting_on);
        INSERT INTO schema_migrations (version) VALUES (5);
      `);
    }
    if (version < 6) {
      // Projects become records of their own (they were only the task's "workstream" text), and people
      // choose the projects they lead. A lead is the admin for that project.
      await db.exec(`
        CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_by TEXT REFERENCES users(id), created_at TEXT NOT NULL);
        CREATE UNIQUE INDEX projects_name ON projects(lower(name));
        CREATE TABLE project_leads (
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, owner_id TEXT NOT NULL REFERENCES owners(id),
          created_by TEXT REFERENCES users(id), created_at TEXT NOT NULL, PRIMARY KEY (project_id, owner_id)
        );
        CREATE INDEX project_leads_owner ON project_leads(owner_id);
        ALTER TABLE tasks ADD COLUMN project_id TEXT REFERENCES projects(id);
        CREATE INDEX tasks_project ON tasks(project_id);
      `);
      // Every existing workstream becomes a project; names that differ only in case or spacing are one project.
      const at = now();
      for (const { name } of await db.prepare('SELECT min(trim(workstream)) AS name FROM tasks GROUP BY lower(trim(workstream)) ORDER BY 1').all()) {
        await db.prepare('INSERT INTO projects (id,name,created_at) VALUES (?,?,?)').run(randomUUID(), name, at);
      }
      await db.exec(`
        UPDATE tasks SET project_id=(SELECT p.id FROM projects p WHERE lower(p.name)=lower(trim(tasks.workstream)));
        UPDATE tasks SET workstream=(SELECT p.name FROM projects p WHERE p.id=tasks.project_id);
        INSERT INTO schema_migrations (version) VALUES (6);
      `);
    }
    if (version < 7) {
      // Anyone can give anyone a task: the receiver accepts it with a committed date and time, or declines
      // with a reason. Once accepted, the committed date only moves with a reason, and every move is kept.
      await db.exec(`
        ALTER TABLE tasks ADD COLUMN acceptance TEXT NOT NULL DEFAULT 'accepted' CHECK(acceptance IN ('pending','accepted','declined'));
        ALTER TABLE tasks ADD COLUMN decline_reason TEXT NOT NULL DEFAULT '';
        ALTER TABLE tasks ADD COLUMN responded_at TEXT;
        ALTER TABLE tasks ADD COLUMN due_time TEXT NOT NULL DEFAULT '';
        ALTER TABLE tasks ADD COLUMN due_changes INTEGER NOT NULL DEFAULT 0;
        CREATE TABLE task_due_changes (
          id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
          old_due TEXT NOT NULL, old_time TEXT NOT NULL, new_due TEXT NOT NULL, new_time TEXT NOT NULL,
          reason TEXT NOT NULL, overdue INTEGER NOT NULL DEFAULT 0, changed_by TEXT REFERENCES users(id), changed_at TEXT NOT NULL
        );
        CREATE INDEX task_due_changes_task ON task_due_changes(task_id);
        INSERT INTO schema_migrations (version) VALUES (7);
      `);
    }
    if (version < 8) {
      // "Dependent on others": set while a task waits on someone, remembering the status to return to.
      // Open tasks that already wait on someone move to it now.
      await db.exec(`
        ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_status_check;
        ALTER TABLE tasks ADD CONSTRAINT tasks_status_check CHECK(status IN ('Not started','In progress','Blocked','Dependent on others','Done'));
        ALTER TABLE tasks ADD COLUMN status_before_wait TEXT NOT NULL DEFAULT '';
        UPDATE tasks SET status_before_wait=status, status='Dependent on others', version=version+1
          WHERE status NOT IN ('Done','Dependent on others') AND EXISTS (SELECT 1 FROM task_dependencies d WHERE d.task_id=tasks.id AND d.resolved_at IS NULL);
        INSERT INTO schema_migrations (version) VALUES (8);
      `);
    }
    if (version < 9) {
      // The daily to-do list: each person picks which of their tasks they're doing today. Kept per day, so
      // managers can see today's plan and look back at earlier days.
      await db.exec(`
        CREATE TABLE daily_picks (
          day TEXT NOT NULL, owner_id TEXT NOT NULL REFERENCES owners(id), task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
          picked_by TEXT REFERENCES users(id), picked_at TEXT NOT NULL, PRIMARY KEY (day, owner_id, task_id)
        );
        CREATE INDEX daily_picks_task ON daily_picks(task_id);
        INSERT INTO schema_migrations (version) VALUES (9);
      `);
    }
    if (version < 10) {
      // People sign up with their work email and fill a profile once: phone, who they report to (by email,
      // so it links up whenever that manager joins) and the projects they work on. Existing non-admin accounts
      // are asked for the same details the next time they sign in.
      await db.exec(`
        ALTER TABLE users ADD COLUMN phone TEXT NOT NULL DEFAULT '';
        ALTER TABLE users ADD COLUMN manager_email TEXT NOT NULL DEFAULT '';
        ALTER TABLE users ADD COLUMN profile_done INTEGER NOT NULL DEFAULT 1;
        UPDATE users SET profile_done=0 WHERE role<>'admin';
        CREATE INDEX users_manager ON users(lower(manager_email));
        -- A person is their login (email), not their name: two people may share a name.
        DROP INDEX IF EXISTS owners_name;
        CREATE INDEX owners_name_lookup ON owners(lower(name));
        CREATE TABLE project_members (
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, owner_id TEXT NOT NULL REFERENCES owners(id),
          created_at TEXT NOT NULL, PRIMARY KEY (project_id, owner_id)
        );
        INSERT INTO schema_migrations (version) VALUES (10);
      `);
    }
    if (version < 11) {
      // A task can be shared: besides the person it was given to, others work on it with them. Everyone on
      // it sees it on their own dashboard and can update it.
      await db.exec(`
        CREATE TABLE task_partners (
          task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, owner_id TEXT NOT NULL REFERENCES owners(id),
          added_by TEXT REFERENCES users(id), added_at TEXT NOT NULL, PRIMARY KEY (task_id, owner_id)
        );
        CREATE INDEX task_partners_owner ON task_partners(owner_id);
        INSERT INTO schema_migrations (version) VALUES (11);
      `);
    }
    if (version < 12) {
      // "Parked for later": not important right now. The task keeps its status and comes back when unparked.
      await db.exec(`
        ALTER TABLE tasks ADD COLUMN parked_at TEXT;
        ALTER TABLE tasks ADD COLUMN parked_by TEXT REFERENCES users(id);
        INSERT INTO schema_migrations (version) VALUES (12);
      `);
    }
    if (version < 13) {
      // A new "Admin" role (stored as coordinator): adds projects and departments, otherwise a regular member.
      await db.exec(`
        ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
        ALTER TABLE users ADD CONSTRAINT users_role_check CHECK(role IN ('admin','viewer','assignee','coordinator'));
        INSERT INTO schema_migrations (version) VALUES (13);
      `);
    }
    if (version < 14) {
      // An "Office Display" login: the company-wide board on the office screen, read-only.
      await db.exec(`
        ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
        ALTER TABLE users ADD CONSTRAINT users_role_check CHECK(role IN ('admin','viewer','assignee','coordinator','display'));
        INSERT INTO schema_migrations (version) VALUES (14);
      `);
    }
    if (version < 15) {
      // "Forgot password": one-time links sent by email. Only a hash of the link's token is stored.
      await db.exec(`
        CREATE TABLE password_resets (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL, created_at TEXT NOT NULL);
        CREATE INDEX password_resets_user ON password_resets(user_id);
        INSERT INTO schema_migrations (version) VALUES (15);
      `);
    }
    if (version < 16) {
      // How someone leads a project: Owner, Manager, Technical Lead, or a role a Super Admin adds later.
      // Every lead role runs the project the same way; the role is the person's title on it.
      await db.exec(`
        CREATE TABLE lead_roles (id TEXT PRIMARY KEY, name TEXT NOT NULL, sort_order SERIAL);
        CREATE UNIQUE INDEX lead_roles_name ON lead_roles(lower(name));
        INSERT INTO lead_roles (id,name) VALUES ('owner','Owner'),('manager','Manager'),('technical-lead','Technical Lead');
        ALTER TABLE project_leads ADD COLUMN role_id TEXT REFERENCES lead_roles(id);
        UPDATE project_leads SET role_id='owner';
        INSERT INTO schema_migrations (version) VALUES (16);
      `);
    }
    if (version < 17) {
      // Subtasks: a task can be split into smaller tasks under it, one level deep. Deleting the main task
      // deletes its subtasks.
      await db.exec(`
        ALTER TABLE tasks ADD COLUMN parent_id TEXT REFERENCES tasks(id) ON DELETE CASCADE;
        CREATE INDEX tasks_parent ON tasks(parent_id);
        INSERT INTO schema_migrations (version) VALUES (17);
      `);
    }
    if (version < 18) {
      // Everyone on a shared task answers for themselves: accept with their own date, or decline (or later
      // step out) with a reason. People already sharing a task count as accepted. Reasons notify the person
      // who gave the task and the person's manager.
      await db.exec(`
        ALTER TABLE task_partners ADD COLUMN acceptance TEXT NOT NULL DEFAULT 'accepted';
        ALTER TABLE task_partners ADD COLUMN due TEXT NOT NULL DEFAULT '';
        ALTER TABLE task_partners ADD COLUMN due_time TEXT NOT NULL DEFAULT '';
        ALTER TABLE task_partners ADD COLUMN decline_reason TEXT NOT NULL DEFAULT '';
        ALTER TABLE task_partners ADD COLUMN responded_at TEXT;
        CREATE TABLE notifications (
          id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE, kind TEXT NOT NULL, message TEXT NOT NULL,
          reason TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, read_at TEXT
        );
        CREATE INDEX notifications_user ON notifications(user_id, created_at);
        INSERT INTO schema_migrations (version) VALUES (18);
      `);
    }
    if (version < 19) {
      // BAU (business as usual): a task that comes back on the person's day, every working day (or the days
      // chosen), ticked off one day at a time. The log keeps which days it was done, by whom.
      await db.exec(`
        ALTER TABLE tasks ADD COLUMN repeat TEXT NOT NULL DEFAULT '';
        CREATE TABLE bau_log (
          task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, owner_id TEXT NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
          day TEXT NOT NULL, done_by TEXT REFERENCES users(id), done_at TEXT NOT NULL, PRIMARY KEY (task_id, owner_id, day)
        );
        CREATE INDEX bau_log_day ON bau_log(day);
        INSERT INTO schema_migrations (version) VALUES (19);
      `);
    }
    if (version < 20) {
      // The order people are shown in on the office display, set by the Super Admin (blank = by name).
      await db.exec(`
        ALTER TABLE owners ADD COLUMN display_order INTEGER;
        INSERT INTO schema_migrations (version) VALUES (20);
      `);
    }
    if (version < 21) {
      // The day a task was marked Completed (blank while open). Older done tasks use their last update.
      await db.exec(`
        ALTER TABLE tasks ADD COLUMN completed_at TEXT;
        UPDATE tasks SET completed_at=updated_at WHERE status='Done';
        INSERT INTO schema_migrations (version) VALUES (21);
      `);
    }
  });
}

async function createSchema(db, seedTasks, seedOwner) {
  await db.exec(`
    CREATE TABLE departments (id TEXT PRIMARY KEY, name TEXT NOT NULL, sort_order SERIAL);
    CREATE UNIQUE INDEX departments_name ON departments(lower(name));
    CREATE TABLE owners (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE UNIQUE INDEX owners_name ON owners(lower(name));
    CREATE TABLE users (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL,
      password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','viewer')),
      active INTEGER NOT NULL DEFAULT 1, must_change_password INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX users_email ON users(lower(email));
    CREATE TABLE sessions (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      csrf_token TEXT NOT NULL, expires_at TEXT NOT NULL
    );
    CREATE INDEX sessions_user ON sessions(user_id);
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, department_id TEXT NOT NULL REFERENCES departments(id),
      workstream TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('Not started','In progress','Blocked','Done')),
      priority TEXT NOT NULL CHECK(priority IN ('High','Medium','Low')),
      owner_id TEXT REFERENCES owners(id), assigned TEXT NOT NULL DEFAULT '', due TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '', sort_order REAL NOT NULL, version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT REFERENCES users(id)
    );
    CREATE INDEX tasks_department ON tasks(department_id);
    CREATE INDEX tasks_owner ON tasks(owner_id);
    CREATE TABLE audit_log (
      id SERIAL PRIMARY KEY, actor_id TEXT REFERENCES users(id), actor_name TEXT NOT NULL,
      action TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, entity_name TEXT NOT NULL,
      before_json TEXT, after_json TEXT, created_at TEXT NOT NULL
    );
    CREATE INDEX audit_created ON audit_log(id DESC);
    CREATE TABLE rate_limits (key TEXT PRIMARY KEY, total INTEGER NOT NULL, reset_at BIGINT NOT NULL);
    INSERT INTO schema_migrations (version) VALUES (1);
  `);
  const depts = new Map(['HR', 'IT', 'Admin'].map((name) => [name, randomUUID()]));
  for (const [name, id] of depts) await db.prepare('INSERT INTO departments (id,name) VALUES (?,?)').run(id, name);
  const ownerId = randomUUID();
  if (seedOwner) await db.prepare('INSERT INTO owners (id,name) VALUES (?,?)').run(ownerId, 'Shashi');
  if (seedTasks) {
    const { default: seed } = await import('./seed.json', { with: { type: 'json' } });
    for (const [id, task] of Object.entries(seed)) {
      await db.prepare(`INSERT INTO tasks (id,title,department_id,workstream,status,priority,owner_id,assigned,due,notes,sort_order,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, task.title, depts.get(task.dept), task.group, task.status, task.priority, ownerId, task.assigned, task.due, task.notes, task.order, task.updatedAt, task.updatedAt);
    }
  }
}

const isoDay = (date) => date.toISOString().slice(0, 10);
export function previousWorkday(day) {
  const date = new Date(`${day}T00:00:00Z`);
  do date.setUTCDate(date.getUTCDate() - 1); while ([0, 6].includes(date.getUTCDay()));
  return isoDay(date);
}
function workdayRun(list) {
  const days = new Set(String(list || '').split(',').filter(Boolean).filter((day) => ![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay())));
  if (!days.size) return 0;
  let day = [...days].sort().at(-1);
  let run = 0;
  while (days.has(day)) { run++; day = previousWorkday(day); }
  return run;
}

export async function audit(db, user, action, type, id, name, before = null, after = null) {
  await db.prepare(`INSERT INTO audit_log (actor_id,actor_name,action,entity_type,entity_id,entity_name,before_json,after_json,created_at)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(user?.id || null, user?.name || 'System', action, type, id, name, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, now());
}

export function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, role: user.role, company: user.company || 'fabriq', ownerId: user.owner_id || '', active: Boolean(user.active), mustChangePassword: Boolean(user.must_change_password), phone: user.phone || '', managerEmail: user.manager_email || '', profileDone: user.profile_done === undefined ? true : Boolean(user.profile_done), createdAt: user.created_at };
}

const TASK_SELECT = `SELECT t.*, d.name AS department_name, o.name AS owner_name, u.name AS updated_by_name, a.name AS assigned_by_name, ar.name AS archived_by_name, pk.name AS parked_by_name, pt.title AS parent_title,
    (SELECT COUNT(DISTINCT dp.day) FROM daily_picks dp WHERE dp.task_id=t.id) AS pick_days, (SELECT MAX(dp.day) FROM daily_picks dp WHERE dp.task_id=t.id) AS last_picked, (SELECT string_agg(DISTINCT dp.day, ',') FROM daily_picks dp WHERE dp.task_id=t.id) AS pick_dates
  FROM tasks t JOIN departments d ON d.id=t.department_id
  LEFT JOIN owners o ON o.id=t.owner_id LEFT JOIN users u ON u.id=t.updated_by LEFT JOIN users a ON a.id=t.assigned_by LEFT JOIN users ar ON ar.id=t.archived_by LEFT JOIN users pk ON pk.id=t.parked_by LEFT JOIN tasks pt ON pt.id=t.parent_id`;

export function mapTask(t) {
  return {
    id: t.id, title: t.title, departmentId: t.department_id, department: t.department_name,
    workstream: t.workstream, projectId: t.project_id || '', status: t.status, priority: t.priority, ownerId: t.owner_id || '', owner: t.owner_name || '',
    assignedBy: t.assigned_by_name || '', assignedById: t.assigned_by || '',
    acceptance: t.acceptance || 'accepted', declineReason: t.decline_reason || '', respondedAt: t.responded_at || '',
    dueTime: t.due_time || '', dueChanges: Number(t.due_changes || 0), assigned: t.assigned, due: t.due, notes: t.notes, order: t.sort_order, version: t.version,
    archivedAt: t.archived_at || '', archivedBy: t.archived_at ? t.archived_by_name || '' : '',
    completedAt: t.status === 'Done' ? t.completed_at || t.updated_at || '' : '',
    parkedAt: t.parked_at || '', parkedBy: t.parked_at ? t.parked_by_name || '' : '',
    createdAt: t.created_at, updatedAt: t.updated_at, updatedBy: t.updated_by_name || 'Original tracker',
    parentId: t.parent_id || '', parentTitle: t.parent_id ? t.parent_title || '' : '',
    // How many different days it was picked for "my day": picked again and again but not done means it keeps slipping.
    pickDays: Number(t.pick_days || 0), lastPicked: t.last_picked || '',
    // Working days in a row it was picked, up to its latest pick (weekends skipped, so Friday then Monday is two in a row).
    pickRun: workdayRun(t.pick_dates),
    repeat: t.repeat || '',
  };
}
const DEPENDENCY_SELECT = `SELECT dp.*, t.title AS task_title, (t.status='Done' OR t.archived_at IS NOT NULL) AS task_closed, t.owner_id AS task_owner_id, tow.name AS task_owner_name,
    w.name AS waiting_on_name, c.name AS created_by_name, r.name AS resolved_by_name
  FROM task_dependencies dp JOIN tasks t ON t.id=dp.task_id JOIN owners w ON w.id=dp.waiting_on
  LEFT JOIN owners tow ON tow.id=t.owner_id LEFT JOIN users c ON c.id=dp.created_by LEFT JOIN users r ON r.id=dp.resolved_by`;

export function mapDependency(d) {
  return {
    id: d.id, taskId: d.task_id, taskTitle: d.task_title, taskOwnerId: d.task_owner_id || '', taskOwner: d.task_owner_name || '', taskClosed: Boolean(d.task_closed),
    waitingOnId: d.waiting_on, waitingOn: d.waiting_on_name, reason: d.reason,
    createdBy: d.created_by_name || '', createdAt: d.created_at,
    resolvedAt: d.resolved_at || '', resolvedBy: d.resolved_at ? d.resolved_by_name || '' : '', resolution: d.resolution,
  };
}
export const allDependencies = async (db) => (await db.prepare(`${DEPENDENCY_SELECT} ORDER BY dp.created_at,dp.id`).all()).map(mapDependency);
export const getDependency = async (db, id) => { const row = await db.prepare(`${DEPENDENCY_SELECT} WHERE dp.id=?`).get(id); return row ? mapDependency(row) : null; };
export async function allDueChanges(db) {
  return (await db.prepare(`SELECT c.*, u.name AS changed_by_name FROM task_due_changes c LEFT JOIN users u ON u.id=c.changed_by ORDER BY c.changed_at,c.id`).all())
    .map((c) => ({ id: c.id, taskId: c.task_id, oldDue: c.old_due, oldTime: c.old_time, newDue: c.new_due, newTime: c.new_time, reason: c.reason, overdue: Boolean(c.overdue), changedBy: c.changed_by_name || '', changedAt: c.changed_at }));
}
export async function picksFor(db, day) {
  return (await db.prepare('SELECT * FROM daily_picks WHERE day=? ORDER BY picked_at,task_id').all(day))
    .map((p) => ({ day: p.day, ownerId: p.owner_id, taskId: p.task_id, pickedAt: p.picked_at }));
}
export async function leadRoles(db) {
  return (await db.prepare('SELECT id,name FROM lead_roles ORDER BY sort_order').all()).map((r) => ({ id: r.id, name: r.name }));
}
export async function allProjects(db) {
  const projects = await db.prepare('SELECT * FROM projects ORDER BY lower(name)').all();
  // Counted here so everyone sees a project's real size, not just the tasks they can open.
  const counts = new Map((await db.prepare('SELECT project_id, count(*) AS total FROM tasks WHERE archived_at IS NULL GROUP BY project_id').all()).map((row) => [row.project_id, Number(row.total)]));
  const leads = await db.prepare(`SELECT pl.project_id, pl.owner_id, o.name, r.id AS role_id, r.name AS role FROM project_leads pl JOIN owners o ON o.id=pl.owner_id
    LEFT JOIN lead_roles r ON r.id=pl.role_id ORDER BY r.sort_order NULLS LAST, pl.created_at`).all();
  const members = await db.prepare('SELECT pm.project_id, pm.owner_id, o.name FROM project_members pm JOIN owners o ON o.id=pm.owner_id ORDER BY lower(o.name)').all();
  const people = (rows, id) => rows.filter((row) => row.project_id === id).map((row) => ({ ownerId: row.owner_id, name: row.name }));
  return projects.map((p) => ({ id: p.id, name: p.name, taskCount: counts.get(p.id) || 0, leads: leads.filter((row) => row.project_id === p.id).map((row) => ({ ownerId: row.owner_id, name: row.name, roleId: row.role_id || 'owner', role: row.role || 'Owner' })), members: people(members, p.id) }));
}
async function partnersBy(db, taskId) {
  const rows = await db.prepare(`SELECT tp.task_id, tp.owner_id, o.name, tp.acceptance, tp.due, tp.due_time, tp.decline_reason, tp.responded_at FROM task_partners tp JOIN owners o ON o.id=tp.owner_id ${taskId ? 'WHERE tp.task_id=?' : ''} ORDER BY tp.added_at, lower(o.name)`).all(...(taskId ? [taskId] : []));
  const map = new Map();
  for (const row of rows) { if (!map.has(row.task_id)) map.set(row.task_id, []); map.get(row.task_id).push({ ownerId: row.owner_id, name: row.name, acceptance: row.acceptance || 'accepted', due: row.due || '', dueTime: row.due_time || '', declineReason: row.decline_reason || '', respondedAt: row.responded_at || '' }); }
  return map;
}
export async function allTasks(db) {
  const partners = await partnersBy(db);
  return (await db.prepare(`${TASK_SELECT} ORDER BY t.sort_order,t.created_at,t.id`).all()).map((row) => ({ ...mapTask(row), partners: partners.get(row.id) || [] }));
}
export async function getTask(db, id) {
  const task = await db.prepare(`${TASK_SELECT} WHERE t.id=?`).get(id);
  return task ? { ...mapTask(task), partners: (await partnersBy(db, id)).get(id) || [] } : null;
}
