// BAU (business as usual): tasks that come back on someone's day, every working day or the days chosen,
// and are ticked off one day at a time. They never "finish" (Done stops them), so they stay out of the
// open, overdue, ageing and progress numbers and have their own instead.
export const REPEATS = [
  ['', 'Doesn’t repeat'],
  ['weekdays', 'BAU · every weekday (Mon–Fri)'],
  ['mon-sat', 'BAU · Monday to Saturday'],
  ['daily', 'BAU · every day'],
];
export const repeatLabel = (repeat) => ({ weekdays: 'Mon–Fri', 'mon-sat': 'Mon–Sat', daily: 'Every day' })[repeat] || '';
export const isBau = (task) => Boolean(task?.repeat);

const dayOf = (iso) => new Date(`${iso}T00:00:00Z`);
const isoOf = (date) => date.toISOString().slice(0, 10);
export function bauOn(repeat, day) {
  const weekday = dayOf(day).getUTCDay();
  return repeat === 'daily' || (repeat === 'mon-sat' && weekday !== 0) || (repeat === 'weekdays' && weekday !== 0 && weekday !== 6);
}

// The last few days this BAU task was due for this person (today first), and whether it was done each day.
// Days before the task existed don't count.
export function bauDays(task, ownerId, log, today, count = 10) {
  const done = new Set((log || []).filter((item) => item.taskId === task.id && item.ownerId === ownerId).map((item) => item.day));
  const start = (task.createdAt || '').slice(0, 10);
  const days = [];
  const day = dayOf(today);
  for (let step = 0; step < 60 && days.length < count; step++) {
    const iso = isoOf(day);
    if (start && iso < start) break;
    if (bauOn(task.repeat, iso)) days.push({ day: iso, done: done.has(iso), today: iso === today });
    day.setUTCDate(day.getUTCDate() - 1);
  }
  return days;
}

// How reliably it's done: the share of its past days (not counting today, which isn't over) that were ticked.
export function bauRate(days) {
  const past = days.filter((item) => !item.today);
  return past.length ? Math.round(past.filter((item) => item.done).length / past.length * 100) : null;
}
