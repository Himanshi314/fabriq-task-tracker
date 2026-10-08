import { useState } from 'react';
import { CalendarDays, UserRound, UserRoundPen, Flag, AlertCircle, Archive } from 'lucide-react';
import Modal from './Modal.jsx';
import { STATUSES, PRIORITIES, statusClass } from '../../shared/constants.js';

const writable = ['title', 'departmentId', 'workstream', 'status', 'priority', 'ownerId', 'assigned', 'due', 'notes'];
function formFrom(task, departments, defaultDepartment) {
  return task ? Object.fromEntries(writable.map((key) => [key, task[key]])) : { title: '', departmentId: defaultDepartment || departments[0]?.id || '', workstream: '', status: 'Not started', priority: 'Medium', ownerId: '', assigned: '', due: '', notes: '' };
}
export const formatDate = (date) => date ? new Date(`${date}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Not set';
export const formatDateTime = (value) => new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
// Who the task is for and who handed it to them; tasks from before this was recorded have no assigner.
const Assignment = ({ task }) => <><div className="detail-item"><UserRound size={16} /><span>Assigned to: {task.owner || 'Unassigned'}</span></div>{task.owner && <div className="detail-item"><UserRoundPen size={16} /><span>Assigned by: {task.assignedBy || 'Not recorded'}</span></div>}</>;

export default function TaskEditor({ task, departments, owners, workstreams, defaultDepartment, onSave, onClose, onReload }) {
  const [form, setForm] = useState(() => formFrom(task, departments, defaultDepartment));
  const [version, setVersion] = useState(task?.version);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const change = (event) => setForm((previous) => ({ ...previous, [event.target.name]: event.target.value }));
  async function submit(event) {
    event.preventDefault();
    if (form.assigned && form.due && form.due < form.assigned) { setError('Due date cannot be before the assigned date.'); return; }
    setBusy(true); setError('');
    try { await onSave(task?.id, { ...form, ...(task ? { version } : {}) }); onClose(); }
    catch (error) { setError(error.message); if (error.status === 409) setConflict(true); }
    finally { setBusy(false); }
  }
  async function reload() {
    setBusy(true);
    try {
      const latest = await onReload(task.id);
      if (!latest) { setError('This task was deleted. Close this window to continue.'); return; }
      setForm(formFrom(latest)); setVersion(latest.version); setConflict(false); setError('');
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  return <Modal wide title={task ? 'Edit task' : 'Add a task'} subtitle={task ? 'Keep the details and next step up to date.' : 'Say who it’s assigned to and what happens next.'} onClose={onClose} busy={busy}>
    <form className="task-form" onSubmit={submit}>
      <label className="full">Task<input name="title" value={form.title} onChange={change} placeholder="What needs to get done?" maxLength={200} required autoFocus /></label>
      <label>Department<select name="departmentId" aria-label="Department" value={form.departmentId} onChange={change} required>{departments.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
      <label>Workstream<input name="workstream" aria-label="Workstream" value={form.workstream} onChange={change} list="workstreams" placeholder="e.g. Pantry & Meals" maxLength={80} required /><datalist id="workstreams">{workstreams.map((value) => <option value={value} key={value} />)}</datalist></label>
      <label>Status<select name="status" aria-label="Status" value={form.status} onChange={change}>{STATUSES.map((value) => <option key={value}>{value}</option>)}</select>{task?.status === 'Done' && form.status !== 'Done' && <small>Saving reopens it and moves it back to Active.</small>}</label>
      <label>Priority<select name="priority" aria-label="Priority" value={form.priority} onChange={change}>{PRIORITIES.map((value) => <option key={value}>{value}</option>)}</select></label>
      <label className="full">Assigned to<select name="ownerId" aria-label="Assigned to" value={form.ownerId} onChange={change}><option value="">Unassigned</option>{owners.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>{form.ownerId && <small>{task && form.ownerId === task.ownerId ? task.assignedBy ? `Assigned by ${task.assignedBy}` : 'Who assigned this wasn’t recorded.' : 'You’ll be recorded as the person who assigned it.'}</small>}</label>
      <label>Assigned date<input name="assigned" type="date" value={form.assigned} onChange={change} /></label>
      <label>Due date<input name="due" type="date" value={form.due} min={form.assigned || undefined} onChange={change} /></label>
      <label className="full">Notes / next step<textarea name="notes" aria-label="Notes / next step" value={form.notes} onChange={change} rows={4} maxLength={10000} placeholder="What’s the latest? What happens next?" /></label>
      {error && <div className="form-error full" role="alert">{error}{conflict && <button className="button small" type="button" disabled={busy} onClick={reload}>Load latest task</button>}</div>}
      <div className="form-actions full"><span className="muted">Changes are shared with everyone.</span><button type="button" className="button" onClick={onClose} disabled={busy}>Cancel</button><button className="button primary" disabled={busy || conflict}>{busy ? 'Saving…' : 'Save task'}</button></div>
    </form>
  </Modal>;
}

export function TaskDetails({ task, onRestore, onClose }) {
  return <Modal title={task.title} subtitle={`${task.department} · ${task.workstream}`} wide onClose={onClose}>
    <div className="detail-grid"><div><span className={`status-label ${statusClass(task.status)}`}>{task.status}</span></div><div className="detail-item"><Flag size={16} /><span>{task.priority} priority</span></div><Assignment task={task} /><div className="detail-item"><CalendarDays size={16} /><span>Assigned on: {formatDate(task.assigned)}</span></div><div className="detail-item"><CalendarDays size={16} /><span>Due: {formatDate(task.due)}</span></div></div>
    <section className="detail-notes"><span className="eyebrow">Notes / next step</span><p>{task.notes || 'No notes added yet.'}</p></section>{task.archivedAt && <div className="archived-note"><Archive size={16} /><span>Archived {formatDateTime(task.archivedAt)}{task.archivedBy && ` by ${task.archivedBy}`}. It is hidden from the active list, progress and reports{onRestore ? ' until you restore it.' : '.'}</span>{onRestore && <button className="button small" onClick={onRestore}>Restore task</button>}</div>}<p className="muted detail-footer">Updated by {task.updatedBy} · {new Date(task.updatedAt).toLocaleString('en-IN')}</p>
  </Modal>;
}

// Assignees report progress on their own tasks: status and notes only.
export function UpdateTask({ task, onSave, onClose, onReload }) {
  const [form, setForm] = useState({ status: task.status, notes: task.notes });
  const [current, setCurrent] = useState(task);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const change = (event) => setForm((previous) => ({ ...previous, [event.target.name]: event.target.value }));
  async function submit(event) {
    event.preventDefault();
    setBusy(true); setError('');
    try { await onSave(current.id, { ...form, version: current.version }); onClose(); }
    catch (error) { setError(error.message); if (error.status === 409) setConflict(true); }
    finally { setBusy(false); }
  }
  async function reload() {
    setBusy(true);
    try {
      const latest = await onReload(current.id);
      if (!latest) { setError('This task is no longer assigned to you. Close this window to continue.'); return; }
      setCurrent(latest); setForm({ status: latest.status, notes: latest.notes }); setConflict(false); setError('');
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  return <Modal wide title={current.title} subtitle={`${current.department} · ${current.workstream}`} onClose={onClose} busy={busy}>
    <div className="detail-grid"><div className="detail-item"><Flag size={16} /><span>{current.priority} priority</span></div><Assignment task={current} /><div className="detail-item"><CalendarDays size={16} /><span>Assigned on: {formatDate(current.assigned)}</span></div><div className="detail-item"><CalendarDays size={16} /><span>Due: {formatDate(current.due)}</span></div></div>
    <form className="task-form update-task-form" onSubmit={submit}>
      <label className="full">Status<select name="status" aria-label="Status" value={form.status} onChange={change} autoFocus>{STATUSES.map((value) => <option key={value}>{value}</option>)}</select></label>
      <label className="full">Notes / next step<textarea name="notes" aria-label="Notes / next step" value={form.notes} onChange={change} rows={4} maxLength={10000} placeholder="What did you do? Anything HR should know?" /></label>
      {error && <div className="form-error full" role="alert">{error}{conflict && <button className="button small" type="button" disabled={busy} onClick={reload}>Load latest task</button>}</div>}
      <div className="form-actions full"><span className="muted">HR sees your update right away.</span><button type="button" className="button" onClick={onClose} disabled={busy}>Cancel</button><button className="button primary" disabled={busy || conflict}>{busy ? 'Saving…' : 'Save update'}</button></div>
    </form>
  </Modal>;
}

export function DeleteTask({ task, onDelete, onClose }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function remove() {
    setBusy(true); setError('');
    try { await onDelete(task); onClose(); }
    catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  return <Modal title="Delete this task?" onClose={onClose} busy={busy}><div className="delete-message"><AlertCircle size={24} /><p><strong>{task.title}</strong> will be removed from the tracker. This action is recorded in the activity log.</p></div>{error && <p className="form-error" role="alert">{error}</p>}<div className="form-actions"><button className="button" onClick={onClose} disabled={busy}>Cancel</button><button className="button danger" onClick={remove} disabled={busy}>{busy ? 'Deleting…' : 'Delete task'}</button></div></Modal>;
}
