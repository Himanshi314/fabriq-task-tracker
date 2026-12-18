import { useState } from 'react';
import { Inbox, Send, CalendarClock, Check, X } from 'lucide-react';
import Modal from './Modal.jsx';
import { formatDate, formatDateTime } from './TaskEditor.jsx';

export const formatDue = (due, time) => due ? `${formatDate(due)}${time ? `, ${time}` : ''}` : 'No date';

// Everything waiting on the signed-in person to answer or follow up:
// asks for them to accept or decline, their own asks that are pending or declined,
// and tasks of theirs that are past the date they committed to.
export default function Requests({ incoming, outgoing, late, owners, me, today, onAccept, onDecline, onResend, onWithdraw, onReask, answersOf = () => [], onMoveDate, onOpen }) {
  if (!incoming.length && !outgoing.length && !late.length) return null;
  return <section className="requests" aria-label="Requests">
    {incoming.length > 0 && <div className="request-group">
      <h3><Inbox size={16} />Requests for you <span>{incoming.length}</span></h3>
      <ul>{incoming.map((task) => <IncomingRequest key={task.id} task={task} me={me} today={today} onAccept={onAccept} onDecline={onDecline} onOpen={onOpen} />)}</ul>
    </div>}
    {late.length > 0 && <div className="request-group late">
      <h3><CalendarClock size={16} />Past the date you committed to <span>{late.length}</span></h3>
      <ul>{late.map((task) => <li key={task.id} className="request-item">
        <div className="request-copy"><button className="request-title" aria-label={`Open ${task.title}`} onClick={() => onOpen(task)}>{task.title}</button><small>Committed to {formatDue(task.due, task.dueTime)}{task.dueChanges > 0 && ` · moved ${task.dueChanges}×`}</small></div>
        <button className="button small" onClick={() => onMoveDate(task)}><CalendarClock size={14} />Give a reason and new date</button>
      </li>)}</ul>
    </div>}
    {outgoing.length > 0 && <div className="request-group">
      <h3><Send size={16} />Your asks <span>{outgoing.length}</span></h3>
      <ul>{outgoing.map((task) => <OutgoingRequest key={task.id} task={task} people={answersOf(task)} owners={owners} me={me} onResend={onResend} onWithdraw={onWithdraw} onReask={onReask} onOpen={onOpen} />)}</ul>
    </div>}
  </section>;
}

function IncomingRequest({ task, me, today, onAccept, onDecline, onOpen }) {
  const shared = task.ownerId !== me;
  const others = [task.ownerId !== me ? task.owner : '', ...(task.partners || []).filter((p) => p.ownerId !== me).map((p) => p.name)].filter(Boolean);
  const [mode, setMode] = useState('');
  const [due, setDue] = useState(task.due && task.due >= today ? task.due : '');
  const [time, setTime] = useState('');
  const [start, setStart] = useState(task.assigned || today);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(action) {
    setBusy(true); setError('');
    try { await action(); } catch (error) { setError(error.message); setBusy(false); }
  }
  return <li className="request-item incoming">
    <div className="request-copy">
      <button className="request-title" aria-label={`Open ${task.title}`} onClick={() => onOpen(task)}>{task.title}</button>
      <small>From {task.assignedBy || 'someone'}{task.workstream && ` · ${task.workstream}`}{task.due && ` · needed by ${formatDate(task.due)}`}{others.length > 0 && ` · with ${others.join(', ')}`}</small>{shared && <small className="request-hint">Shared with you. You answer for yourself, whenever suits you.</small>}
      {task.notes && <p className="request-notes">{task.notes}</p>}
      {mode === 'accept' && <form className="request-form" onSubmit={(event) => { event.preventDefault(); run(() => onAccept(task, shared ? { due, dueTime: time } : { start, due, dueTime: time })); }}>
        {!shared && <label>I’ll start on<input type="date" aria-label="I’ll start on" value={start} max={due || undefined} onChange={(event) => setStart(event.target.value)} required /></label>}
        {task.repeat ? <p className="request-hint wide">BAU: no end date. It comes back on your day {task.repeat === 'daily' ? 'every day' : task.repeat === 'mon-sat' ? 'Monday to Saturday' : 'every weekday'} to tick off.</p> : <><label>I’ll finish by<input type="date" aria-label="I’ll finish by" value={due} min={(shared ? task.assigned : start) || undefined} onChange={(event) => setDue(event.target.value)} required autoFocus /></label>
        <label>Time (optional)<input type="time" aria-label="Time (optional)" value={time} onChange={(event) => setTime(event.target.value)} /></label></>}
        <div className="request-form-actions"><button type="button" className="button small" disabled={busy} onClick={() => setMode('')}>Cancel</button><button className="button small primary" disabled={busy}>{busy ? 'Saving…' : 'Accept'}</button></div>
      </form>}
      {mode === 'decline' && <form className="request-form" onSubmit={(event) => { event.preventDefault(); run(() => onDecline(task, { reason: reason.trim() })); }}>
        <label className="wide">Why can’t you take this on?<input aria-label="Why can’t you take this on?" value={reason} onChange={(event) => setReason(event.target.value)} required minLength={3} maxLength={500} placeholder="e.g. On leave next week" autoFocus /></label>
        <p className="request-hint wide">{task.assignedBy || 'Whoever gave it'} and your manager will see your reason.</p>
        <div className="request-form-actions"><button type="button" className="button small" disabled={busy} onClick={() => setMode('')}>Cancel</button><button className="button small danger" disabled={busy}>{busy ? 'Saving…' : 'Decline'}</button></div>
      </form>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
    {!mode && <div className="request-actions"><button className="button small primary" onClick={() => setMode('accept')}><Check size={14} />Accept</button><button className="button small" onClick={() => setMode('decline')}><X size={14} />Decline</button></div>}
  </li>;
}

function OutgoingRequest({ task, people, owners, me, onResend, onWithdraw, onReask, onOpen }) {
  const [resending, setResending] = useState(false);
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const main = people.find((person) => person.main);
  const declined = people.some((person) => person.acceptance === 'declined');
  // The whole ask can be withdrawn until anyone has started on it.
  const nobodyIn = people.every((person) => person.acceptance !== 'accepted');
  async function run(action) {
    setBusy(true); setError('');
    try { await action(); setBusy(false); } catch (error) { setError(error.message); setBusy(false); }
  }
  return <li className={`request-item ${declined ? 'declined' : ''}`}>
    <div className="request-copy">
      <button className="request-title" aria-label={`Open ${task.title}`} onClick={() => onOpen(task)}>{task.title}</button>
      <ul className="answer-list">{people.map((person) => <li key={person.ownerId} className={`answer ${person.acceptance}`}>
        <span className="answer-who">{person.name}{!person.main && <em> (shared)</em>}</span>
        <span className="answer-state">{person.acceptance === 'accepted' ? `Accepted${person.due ? ` · by ${formatDate(person.due)}` : ''}` : person.acceptance === 'declined' ? `Declined${person.respondedAt ? ` · ${formatDateTime(person.respondedAt)}` : ''}` : 'Waiting to accept'}</span>
        {person.acceptance === 'declined' && person.declineReason && <span className="answer-reason">Reason: “{person.declineReason}”</span>}
        {person.acceptance === 'declined' && onReask && <button className="button small" disabled={busy} onClick={() => run(() => onReask(task, person))}>Ask {person.name.split(' ')[0]} again</button>}
      </li>)}</ul>
      {resending && <form className="request-form" onSubmit={(event) => { event.preventDefault(); run(() => onResend(task, to)); }}>
        <label className="wide">Send it to<select aria-label="Send it to" value={to} onChange={(event) => setTo(event.target.value)} required autoFocus><option value="" disabled>Choose a person</option>{owners.filter((item) => item.id !== task.ownerId).map((item) => <option key={item.id} value={item.id}>{item.id === me ? `${item.name} (me)` : item.name}</option>)}</select></label>
        <div className="request-form-actions"><button type="button" className="button small" disabled={busy} onClick={() => setResending(false)}>Cancel</button><button className="button small primary" disabled={busy}>{busy ? 'Sending…' : 'Send'}</button></div>
      </form>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
    {!resending && <div className="request-actions">{main?.acceptance === 'declined' && <button className="button small primary" onClick={() => setResending(true)}><Send size={14} />Send to someone else</button>}{nobodyIn && <button className="button small" disabled={busy} onClick={() => run(() => onWithdraw(task))}>Withdraw</button>}</div>}
  </li>;
}

// Moving a committed date: a new date (and time) and a reason. Every move is counted and kept.
export function MoveDate({ task, history, onSave, onClose }) {
  const [due, setDue] = useState(task.due);
  const [time, setTime] = useState(task.dueTime);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    setBusy(true); setError('');
    try { await onSave(task, { due, dueTime: time, reason: reason.trim() }); onClose(); }
    catch (error) { setError(error.message); setBusy(false); }
  }
  return <Modal wide title="Change the committed date" subtitle={`${task.title} · committed to ${formatDue(task.due, task.dueTime)}`} onClose={onClose} busy={busy}>
    <form className="task-form" onSubmit={submit}>
      <label>New date<input type="date" aria-label="New date" value={due} min={task.assigned || undefined} onChange={(event) => setDue(event.target.value)} required />{task.assigned && <small>Not before the start date, {formatDate(task.assigned)}.</small>}</label>
      <label>Time (optional)<input type="time" aria-label="New time" value={time} onChange={(event) => setTime(event.target.value)} /></label>
      <label className="full">Why is it moving?<textarea aria-label="Why is it moving?" rows={2} value={reason} onChange={(event) => setReason(event.target.value)} required minLength={3} maxLength={500} placeholder="e.g. Waiting for the final numbers" autoFocus /></label>
      <p className="muted full">Whoever gave you this task and your manager will see your reason.</p>
      {error && <div className="form-error full" role="alert">{error}</div>}
      <div className="form-actions full"><span className="muted">{task.dueChanges ? `Moved ${task.dueChanges}× so far. This will be counted too.` : 'This change is counted and kept in the task’s history.'}</span><button type="button" className="button" onClick={onClose} disabled={busy}>Cancel</button><button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Move date'}</button></div>
    </form>
    <DueHistory history={history} />
  </Modal>;
}

export function DueHistory({ history }) {
  if (!history.length) return null;
  return <section className="due-history"><span className="eyebrow">Date changes ({history.length})</span><ol>{history.map((item) => <li key={item.id}>
    <span className="due-move">{formatDue(item.oldDue, item.oldTime)} → <strong>{formatDue(item.newDue, item.newTime)}</strong>{item.overdue && <em className="due-late">after it was overdue</em>}</span>
    <span className="due-why">“{item.reason}”</span>
    <small>{item.changedBy || 'Someone'} · {formatDateTime(item.changedAt)}</small>
  </li>)}</ol></section>;
}
