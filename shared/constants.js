export const STATUSES = ['Not started', 'In progress', 'Blocked', 'Dependent on others', 'Done'];
// Set automatically while a task has someone it is waiting on; goes back to the previous status when the last one is resolved.
export const WAITING = 'Dependent on others';
export const PRIORITIES = ['High', 'Medium', 'Low'];
// admin = Super Admin (full control, deletes); coordinator = Admin (adds projects and departments, otherwise a
// regular member); assignee = member; viewer = read-only (older accounts).
export const ROLES = ['admin', 'viewer', 'assignee', 'coordinator', 'display'];
export const ROLE_LABELS = { admin: 'Super Admin', coordinator: 'Admin', assignee: 'Member', viewer: 'Viewer', display: 'Office Display' };
// What people see for each stored status (the stored values stay the same).
export const STATUS_LABELS = { 'Not started': 'Not Started', 'In progress': 'In Progress', Blocked: 'Blocked', 'Dependent on others': 'Awaiting Dependencies', Done: 'Completed' };
export const statusLabel = (status) => STATUS_LABELS[status] || status;
// The two companies sharing the tracker. Each account belongs to one; its workspace takes that brand.
export const COMPANIES = ['fabriq', 'mtv'];
export const COMPANY_NAMES = { fabriq: 'fabrIQ', mtv: 'MEIL Tech Ventures' };
export const statusClass = (status) => ({ 'Not started': 'todo', 'In progress': 'progress', Blocked: 'blocked', 'Dependent on others': 'waiting', Done: 'done' })[status];

export function summarize(tasks, today) {
  const counts = Object.fromEntries(STATUSES.map((status) => [status, tasks.filter((task) => task.status === status).length]));
  return {
    total: tasks.length,
    done: counts.Done,
    percent: tasks.length ? Math.round(counts.Done / tasks.length * 100) : 0,
    counts,
    overdue: tasks.filter((task) => task.status !== 'Done' && task.due && task.due < today).length,
    missingDue: tasks.filter((task) => task.status !== 'Done' && !task.due).length,
  };
}
