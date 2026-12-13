export const STATUSES = ['Not started', 'In progress', 'Blocked', 'Dependent on others', 'Done'];
// Set automatically while a task has someone it is waiting on; goes back to the previous status when the last one is resolved.
export const WAITING = 'Dependent on others';
export const PRIORITIES = ['High', 'Medium', 'Low'];
export const ROLES = ['admin', 'viewer', 'assignee'];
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
