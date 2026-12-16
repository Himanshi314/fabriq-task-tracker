import { useEffect, useRef, useState } from 'react';
import { CalendarDays, UserRound, UserRoundPen, Flag, AlertCircle, Archive } from 'lucide-react';
import Modal from './Modal.jsx';
import { STATUSES, PRIORITIES, statusClass, statusLabel } from '../../shared/constants.js';

const writable = ['title', 'departmentId', 'workstream', 'status', 'priority', 'ownerId', 'assigned', 'due', 'notes'];
function formFrom(task, departments, defaultDepartment) {
  return task ? { ...Object.fromEntries(writable.map((key) => [key, task[key]])), partners: (task.partners || []).map((p) => p.ownerId) } : { title: '', departmentId: defaultDepartment || departments[0]?.id || '', workstream: '', status: 'Not started', priority: 'Medium', ownerId: '', assigned: '', due: '', notes: '', partners: [] };
}
export const formatDate = (date) => date ? new Date(`${date}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Not set';
export const formatDateTime = (value) => new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
// Who the task is for and who handed it to them; tasks from before this was recorded have no assigner.
const Assignment = ({ task }) => <><div className="detail-item"><UserRound size={16} /><span>Assigned to: {task.owner || 'Unassigned'}{task.partners?.length ? `, working with ${task.partners.map((p) => p.name).join(', ')}` : ''}</span></div>{task.owner && <div className="detail-item"><UserRoundPen size={16} /><span>Assigned by: {task.assignedBy || 'Not recorded'}</span></div>}</>;

// mode: 'full' (HR admin), 'lead' (editing a task in a project you lead), 'ask' (editing an ask you sent),
// 'new' (anyone else adding a task: an ask, or a full task when it's in a project they lead).
const askKeys = ['title', 'departmentId', 'workstream', 'priority', 'ownerId', 'due', 'notes', 'partners'];
export default function TaskEditor({ task, departments, owners, projects = [], ledProjects = [], mode = 'full', me = '', ownerLocked = false, defaultDepartment, onSave, onClose, onReload }) {
  const blank = () => ({ ...formFrom(task, departments, defaultDepartment), ...(!task && mode === 'lead' && ledProjects.length === 1 ? { workstream: ledProjects[0] } : {}) });
  // A new task's typing is kept on this device until it's saved or cancelled, so it survives an accidental
  // close or refresh and comes back the next time "New task" opens.
  const draftKey = task ? '' : `task-draft:${me || 'me'}:${mode}`;
  const [restored, setRestored] = useState(false);
  const [form, setForm] = useState(() => {
    const start = blank();
    if (!draftKey) return start;
    try {
      const saved = JSON.parse(localStorage.getItem(draftKey) || 'null');
      if (!saved || typeof saved !== 'object') return start;
      const draft = { ...start, ...Object.fromEntries(Object.entries(saved).filter(([key]) => key in start)) };
      if (!departments.some((item) => item.id === draft.departmentId)) draft.departmentId = start.departmentId;
      if (draft.ownerId && !owners.some((item) => item.id === draft.ownerId)) draft.ownerId = start.ownerId;
      draft.partners = (Array.isArray(draft.partners) ? draft.partners : []).filter((id) => owners.some((item) => item.id === id));
      if (JSON.stringify(draft) === JSON.stringify(start)) return start;
      setTimeout(() => setRestored(true));
      return draft;
    } catch { return start; }
  });
  const initial = useRef(task ? form : blank());
  const dirty = JSON.stringify(form) !== JSON.stringify(initial.current);
  useEffect(() => {
    if (!draftKey) return;
    try { if (dirty) localStorage.setItem(draftKey, JSON.stringify(form)); else localStorage.removeItem(draftKey); } catch { /* drafts are only a convenience */ }
  }, [form, dirty, draftKey]);
  const forget = () => { if (draftKey) try { localStorage.removeItem(draftKey); } catch { /* ignore */ } };
  const discard = () => { forget(); onClose(); };
  const [version, setVersion] = useState(task?.version);
  const [dueReason, setDueReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const change = (event) => setForm((previous) => ({ ...previous, [event.target.name]: event.target.value }));
  // HR, and leads inside their own projects, run the whole task; everyone else is asking someone.
  const managing = mode === 'full' || mode === 'lead' || (mode === 'new' && ledProjects.includes(form.workstream));
  const committedMove = Boolean(task && managing && task.acceptance === 'accepted' && task.due && form.due !== task.due && form.ownerId === task.ownerId);
  const forOther = form.ownerId && form.ownerId !== me && (!task || form.ownerId !== task.ownerId);
  async function submit(event) {
    event.preventDefault();
    if (form.assigned && form.due && form.due < form.assigned) { setError('Due date cannot be before the start date.'); return; }
    setBusy(true); setError('');
    const body = managing ? { ...form, ...(committedMove ? { dueReason: dueReason.trim() } : {}) }
      : task ? Object.fromEntries(askKeys.map((key) => [key, form[key]])) : { ...form, status: 'Not started', assigned: '' };
    try { await onSave(task?.id, { ...body, partners: form.partners.filter((id) => id !== form.ownerId), ...(task ? { version } : {}) }); forget(); onClose(); }
    catch (error) { setError(error.message); if (error.status === 409) setConflict(true); }
    finally { setBusy(false); }
  }
  async function reload() {
    setBusy(true);
    try {
      const latest = await onReload(task.id);
      if (!latest) { setError('This task is no longer available. Close this window to continue.'); return; }
      initial.current = formFrom(latest); setForm(initial.current); setVersion(latest.version); setConflict(false); setError('');
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  const projectChoices = mode === 'lead' ? [...new Set([...(task?.workstream ? [task.workstream] : []), ...ledProjects])] : projects;
  const title = task ? (managing ? 'Edit task' : 'Edit your ask') : managing ? 'Add a task' : 'Give someone a task';
  const subtitle = managing ? (task ? 'Keep the details and next step up to date.' : 'Say who it’s for and what happens next.') : 'They’ll accept it with a date they can commit to, or tell you why they can’t.';
  return <Modal wide title={title} subtitle={subtitle} onClose={discard} busy={busy} dirty={dirty}>
    <form className="task-form" onSubmit={submit}>
      {restored && <p className="draft-note full" role="status">We kept the task you hadn’t saved yet.<button type="button" className="link-button" onClick={() => { setForm(blank()); setRestored(false); }}>Start fresh</button></p>}
      <label className="full">Task<input name="title" value={form.title} onChange={change} placeholder="What needs to get done?" maxLength={200} required autoFocus /></label>
      <label>Department<select name="departmentId" aria-label="Department" value={form.departmentId} onChange={change} required>{departments.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
      {mode === 'full'
        ? <label>Project<input name="workstream" aria-label="Project" value={form.workstream} onChange={change} list="workstreams" placeholder="No project" maxLength={80} /><datalist id="workstreams">{projects.map((value) => <option value={value} key={value} />)}</datalist></label>
        : <label>Project<select name="workstream" aria-label="Project" value={form.workstream} onChange={change} required={mode === 'lead'}>{mode === 'lead' ? <option value="" disabled>Choose a project you lead</option> : <option value="">No project</option>}{projectChoices.map((value) => <option value={value} key={value}>{value}{ledProjects.includes(value) && mode !== 'lead' ? ' (you lead)' : ''}</option>)}</select></label>}
      {managing && <label>Status<select name="status" aria-label="Status" value={form.status} onChange={change}>{STATUSES.map((value) => <option key={value} value={value}>{statusLabel(value)}</option>)}</select>{task?.status === 'Done' && form.status !== 'Done' && <small>Saving reopens it and moves it back to Active.</small>}</label>}
      <label>Priority<select name="priority" aria-label="Priority" value={form.priority} onChange={change}>{PRIORITIES.map((value) => <option key={value} value={value}>{statusLabel(value)}</option>)}</select></label>
      <label className="full">{managing ? 'Assigned to' : 'Who should do this?'}<select name="ownerId" aria-label="Assigned to" value={form.ownerId} onChange={change} required={!managing} disabled={ownerLocked}>{managing ? <option value="">Unassigned</option> : <option value="" disabled>Choose a person</option>}{owners.map((item) => <option key={item.id} value={item.id}>{item.id === me ? `${item.name} (me)` : item.name}</option>)}</select>{forOther ? <small>They’ll be asked to accept it and commit to a date. You’ll be recorded as the person who gave it.</small> : form.ownerId && task && form.ownerId === task.ownerId ? <small>{task.assignedBy ? `Given by ${task.assignedBy}` : 'Who gave this wasn’t recorded.'}</small> : null}</label>
      {form.ownerId && <fieldset className="partner-picker full" disabled={ownerLocked}><legend>Working on it together with <span className="muted">(optional)</span></legend><div>{owners.filter((item) => item.id !== form.ownerId).map((item) => { const on = form.partners.includes(item.id); return <label key={item.id} className={`partner-chip ${on ? 'on' : ''}`}><input type="checkbox" checked={on} onChange={() => setForm((previous) => ({ ...previous, partners: on ? previous.partners.filter((id) => id !== item.id) : [...previous.partners, item.id] }))} />{item.id === me ? `${item.name} (me)` : item.name}</label>; })}</div><small>Everyone ticked sees this task on their own dashboard and can update it.</small></fieldset>}
      {managing && <label>Start date<input name="assigned" type="date" value={form.assigned} onChange={change} /></label>}
      <label>{managing ? 'Due date' : 'Needed by (optional)'}<input name="due" aria-label={managing ? 'Due date' : 'Needed by'} type="date" value={form.due} min={form.assigned || undefined} onChange={change} /></label>
      {committedMove && <label className="full">Why is the committed date moving?<input name="dueReason" aria-label="Why is the committed date moving?" value={dueReason} onChange={(event) => setDueReason(event.target.value)} required minLength={3} maxLength={500} placeholder="e.g. Client moved the review" /><small>{task.owner} committed to {formatDate(task.due)}. The change is counted and kept in the task’s history.</small></label>}
      <label className="full">Notes / next step<textarea name="notes" aria-label="Notes / next step" value={form.notes} onChange={change} rows={4} maxLength={10000} placeholder={managing ? 'What’s the latest? What happens next?' : 'Anything they need to know?'} /></label>
      {error && <div className="form-error full" role="alert">{error}{conflict && <button className="button small" type="button" disabled={busy} onClick={reload}>Load latest task</button>}</div>}
      <div className="form-actions full"><span className="muted">{managing ? 'Changes are shared with everyone.' : forOther ? 'They’ll see it under Requests for you.' : 'Changes are shared with everyone.'}</span><button type="button" className="button" onClick={discard} disabled={busy}>Cancel</button><button className="button primary" disabled={busy || conflict}>{busy ? 'Saving…' : !managing && !task && forOther ? 'Send' : 'Save task'}</button></div>
    </form>
  </Modal>;
}

export function TaskDetails({ task, onRestore, onClose, children }) {
  return <Modal title={task.title} subtitle={`${task.department}${task.workstream ? ` · ${task.workstream}` : ''}`} wide onClose={onClose}>
    {task.acceptance === 'pending' && task.owner && <p className="acceptance-note pending">Waiting for {task.owner} to accept{task.assignedBy ? ` (given by ${task.assignedBy})` : ''}.</p>}
    {task.acceptance === 'declined' && <p className="acceptance-note declined">{task.owner} declined{task.declineReason ? `: “${task.declineReason}”` : '.'}</p>}
    <div className="detail-grid"><div><span className={`status-label ${statusClass(task.status)}`}>{statusLabel(task.status)}</span></div><div className="detail-item"><Flag size={16} /><span>{task.priority} priority</span></div><Assignment task={task} /><div className="detail-item"><CalendarDays size={16} /><span>Started: {formatDate(task.assigned)}</span></div><div className="detail-item"><CalendarDays size={16} /><span>Due: {formatDate(task.due)}{task.dueTime && `, ${task.dueTime}`}{task.dueChanges > 0 && ` · moved ${task.dueChanges}×`}</span></div></div>
    <section className="detail-notes"><span className="eyebrow">Notes / next step</span><p>{task.notes || 'No notes added yet.'}</p></section>{task.archivedAt && <div className="archived-note"><Archive size={16} /><span>Archived {formatDateTime(task.archivedAt)}{task.archivedBy && ` by ${task.archivedBy}`}. It is hidden from the active list, progress and reports{onRestore ? ' until you restore it.' : '.'}</span>{onRestore && <button className="button small" onClick={onRestore}>Restore task</button>}</div>}{children}<p className="muted detail-footer">Updated by {task.updatedBy} · {new Date(task.updatedAt).toLocaleString('en-IN')}</p>
  </Modal>;
}

// Assignees report progress on their own tasks: status and notes only.
export function UpdateTask({ task, onSave, onClose, onReload }) {
  const [form, setForm] = useState({ status: task.status, notes: task.notes });
  const [start, setStart] = useState({ status: task.status, notes: task.notes });
  const dirty = form.status !== start.status || form.notes !== start.notes;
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
      setCurrent(latest); setForm({ status: latest.status, notes: latest.notes }); setStart({ status: latest.status, notes: latest.notes }); setConflict(false); setError('');
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  return <Modal wide title={current.title} subtitle={`${current.department}${current.workstream ? ` · ${current.workstream}` : ''}`} onClose={onClose} busy={busy} dirty={dirty}>
    <div className="detail-grid"><div className="detail-item"><Flag size={16} /><span>{current.priority} priority</span></div><Assignment task={current} /><div className="detail-item"><CalendarDays size={16} /><span>Started: {formatDate(current.assigned)}</span></div><div className="detail-item"><CalendarDays size={16} /><span>Due: {formatDate(current.due)}</span></div></div>
    <form className="task-form update-task-form" onSubmit={submit}>
      <label className="full">Status<select name="status" aria-label="Status" value={form.status} onChange={change} autoFocus>{STATUSES.map((value) => <option key={value} value={value}>{statusLabel(value)}</option>)}</select></label>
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
