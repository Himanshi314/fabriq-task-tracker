import { useState } from 'react';
import { Sun, Plus, X, CircleCheck, Repeat, Check } from 'lucide-react';
import { repeatLabel } from '../bau.js';
import { STATUSES, statusClass, statusLabel } from '../../shared/constants.js';
import { formatDate } from './TaskEditor.jsx';

// Your daily to-do list: the tasks you've picked for today. Your project leads and HR see the picks.
// When nothing is picked yet, it suggests what's most pressing: overdue, due soon, already in progress.
export default function MyDay({ picks, candidates, today, pending, onPick, onStatus, onOpen, bau = [], onBau }) {
  const [adding, setAdding] = useState(false);
  const pickedIds = new Set(picks.map((task) => task.id));
  const rest = candidates.filter((task) => !pickedIds.has(task.id)).sort((a, b) => rank(a, today) - rank(b, today) || (a.due || '9999').localeCompare(b.due || '9999'));
  const suggestions = rest.slice(0, 4);
  const done = picks.filter((task) => task.status === 'Done').length;
  const bauDone = bau.filter((item) => item.done).length;
  if (!picks.length && !rest.length && !bau.length) return null;
  return <section className="my-day" aria-label="My day">
    <div className="my-day-heading">
      <h3><Sun size={16} />My day <span className="my-day-date">{formatDate(today)}</span></h3>
      {picks.length > 0 && <span className="my-day-count">{done} of {picks.length} done</span>}
    </div>
    {bau.length > 0 && <div className="bau-today" aria-label="BAU today">
      <div className="bau-head"><span className="eyebrow"><Repeat size={12} />BAU today</span><span className={`bau-count ${bauDone === bau.length ? 'all' : ''}`}>{bauDone} of {bau.length} done</span></div>
      <ul>{bau.map(({ task, done: ticked }) => <li key={task.id} className={ticked ? 'is-done' : ''}>
        <button className={`bau-tick ${ticked ? 'on' : ''}`} role="checkbox" aria-checked={ticked} aria-label={`${task.title}: done for today`} disabled={pending.has(`bau:${task.id}`)} onClick={() => onBau(task, !ticked)}>{ticked && <Check size={13} />}</button>
        <button className="my-day-title" aria-label={`Open ${task.title}`} onClick={() => onOpen(task)}>{task.title}</button>
        <small>{repeatLabel(task.repeat)}</small>
      </li>)}</ul>
    </div>}
    {picks.length > 0
      ? <ul className="my-day-list">{picks.map((task) => <li key={task.id} className={task.status === 'Done' ? 'is-done' : ''}>
          {task.status === 'Done' ? <CircleCheck size={16} className="my-day-check" /> : <Sun size={14} className="my-day-sun" />}
          <button className="my-day-title" aria-label={`Open ${task.title}`} onClick={() => onOpen(task)}>{task.title}</button>
          {task.due && task.status !== 'Done' && <small className={task.due < today ? 'late' : ''}>{task.due < today ? 'Overdue · ' : task.due === today ? 'Due today · ' : 'Due '}{formatDate(task.due)}</small>}
          <select className={`status-select ${statusClass(task.status)}`} aria-label={`${task.title}: progress today`} value={task.status} disabled={pending.has(task.id)} title={task.status} onChange={(event) => onStatus(task, event.target.value)}>{STATUSES.map((value) => <option key={value} value={value}>{statusLabel(value)}</option>)}</select>
          {task.status !== 'Done' && <button className="icon-button" aria-label={`Remove ${task.title} from my day`} title="Take off today" disabled={pending.has(`pick:${task.id}`)} onClick={() => onPick(task, false)}><X size={14} /></button>}
        </li>)}</ul>
      : rest.length === 0 ? null : <p className="my-day-empty">What are you working on today? Select the ☀ next to a task to add it here.</p>}
    {rest.length > 0 && (picks.length === 0 || adding
      ? <div className="my-day-suggest">
          <span className="eyebrow">{picks.length ? 'Add to today' : 'Suggested'}</span>
          <div className="my-day-chips">{(adding ? rest : suggestions).map((task) => <button key={task.id} className="my-day-chip" disabled={pending.has(`pick:${task.id}`)} onClick={() => onPick(task, true)} aria-label={`Add ${task.title} to today`}><Plus size={13} /><span>{task.title}</span>{hint(task, today) && <small className={hint(task, today) === 'overdue' ? 'late' : ''}>{hint(task, today)}</small>}</button>)}</div>
          {picks.length > 0 && <button className="link-button" onClick={() => setAdding(false)}>Done adding</button>}
          {!adding && rest.length > suggestions.length && <button className="link-button" onClick={() => setAdding(true)}>Show all {rest.length}</button>}
        </div>
      : <button className="link-button my-day-more" onClick={() => setAdding(true)}><Plus size={13} />Add more to today</button>)}
  </section>;
}

// Most pressing first: overdue, due today, in progress, due within 3 days, then everything else.
function rank(task, today) {
  if (task.due && task.due < today) return 0;
  if (task.due === today) return 1;
  if (task.status === 'In progress') return 2;
  if (task.due && (Date.parse(task.due) - Date.parse(today)) / 86400000 <= 3) return 3;
  return 4;
}
function hint(task, today) {
  if (task.due && task.due < today) return 'overdue';
  if (task.due === today) return 'due today';
  if (task.status === 'In progress') return 'in progress';
  return '';
}
