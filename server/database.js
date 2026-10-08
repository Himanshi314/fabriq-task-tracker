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
    if (version > 3) throw new Error('This database was created by a newer app version.');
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

export async function audit(db, user, action, type, id, name, before = null, after = null) {
  await db.prepare(`INSERT INTO audit_log (actor_id,actor_name,action,entity_type,entity_id,entity_name,before_json,after_json,created_at)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(user?.id || null, user?.name || 'System', action, type, id, name, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, now());
}

export function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, role: user.role, ownerId: user.owner_id || '', active: Boolean(user.active), mustChangePassword: Boolean(user.must_change_password), createdAt: user.created_at };
}

const TASK_SELECT = `SELECT t.*, d.name AS department_name, o.name AS owner_name, u.name AS updated_by_name, a.name AS assigned_by_name, ar.name AS archived_by_name
  FROM tasks t JOIN departments d ON d.id=t.department_id
  LEFT JOIN owners o ON o.id=t.owner_id LEFT JOIN users u ON u.id=t.updated_by LEFT JOIN users a ON a.id=t.assigned_by LEFT JOIN users ar ON ar.id=t.archived_by`;

export function mapTask(t) {
  return {
    id: t.id, title: t.title, departmentId: t.department_id, department: t.department_name,
    workstream: t.workstream, status: t.status, priority: t.priority, ownerId: t.owner_id || '', owner: t.owner_name || '',
    assignedBy: t.assigned_by_name || '', assigned: t.assigned, due: t.due, notes: t.notes, order: t.sort_order, version: t.version,
    archivedAt: t.archived_at || '', archivedBy: t.archived_at ? t.archived_by_name || '' : '',
    createdAt: t.created_at, updatedAt: t.updated_at, updatedBy: t.updated_by_name || 'Original tracker',
  };
}
export const allTasks = async (db) => (await db.prepare(`${TASK_SELECT} ORDER BY t.sort_order,t.created_at,t.id`).all()).map(mapTask);
export const getTask = async (db, id) => { const task = await db.prepare(`${TASK_SELECT} WHERE t.id=?`).get(id); return task ? mapTask(task) : null; };
