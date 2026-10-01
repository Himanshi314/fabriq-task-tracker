export const STATUSES = ['Not started', 'In progress', 'Blocked', 'Done'];
export const PRIORITIES = ['High', 'Medium', 'Low'];
export const ROLES = ['admin', 'viewer', 'assignee'];
export const statusClass = (status) => ({ 'Not started': 'todo', 'In progress': 'progress', Blocked: 'blocked', Done: 'done' })[status];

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
