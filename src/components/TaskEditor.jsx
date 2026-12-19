import { useEffect, useRef, useState } from 'react';
import { repeatLabel } from '../bau.js';
import { CalendarDays, UserRound, UserRoundPen, Flag, AlertCircle, Archive, Plus, X, CornerDownRight, ListChecks, CircleCheck } from 'lucide-react';
import Modal from './Modal.jsx';
import { STATUSES, PRIORITIES, WAITING, statusClass, statusLabel } from '../../shared/constants.js';

const writable = ['title', 'departmentId', 'workstream', 'status', 'priority', 'ownerId', 'assigned', 'due', 'notes', 'repeat'];
function formFrom(task, departments, defaultDepartment) {
  return task ? { ...Object.fromEntries(writable.map((key) => [key, task[key]])), partners: (task.partners || []).map((p) => p.ownerId) } : { title: '', departmentId: defaultDepartment || departments[0]?.id || '', workstream: '', status: 'Not started', priority: 'Medium', ownerId: '', assigned: '', due: '', notes: '', partners: [], repeat: '' };
}
export const formatDate = (date) => date ? new Date(`${date}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Not set';
export const formatDateTime = (value) => new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
// Who the task is for and who handed it to them; tasks from before this was recorded have no assigner.
const Assignment = ({ task }) => <><div className="detail-item"><UserRound size={16} /><span>Assigned to: {task.owner || 'Unassigned'}{task.partners?.length ? `, working with ${task.partners.map((p) => p.name).join(', ')}` : ''}</span></div>{task.owner && <div className="detail-item"><UserRoundPen size={16} /><span>Assigned by: {task.assignedBy || 'Not recorded'}</span></div>}</>;

// mode: 'full' (HR admin), 'lead' (editing a task in a project you lead), 'ask' (editing an ask you sent),
// 'new' (anyone else adding a task: an ask, or a full task when it's in a project they lead).
const askKeys = ['title', 'departmentId', 'workstream', 'priority', 'ownerId', 'due', 'notes', 'partners', 'repeat'];
// parent: adding a subtask under that task. subtasks: the task's existing subtasks; new ones can be typed in below.
let rowKey = 0;
export default function TaskEditor({ task, parent = null, subtasks = [], onAddSubtasks, departments, owners, projects = [], ledProjects = [], mode = 'full', me = '', ownerLocked = false, defaultDepartment, onSave, onClose, onReload }) {
  const blank = () => ({ ...formFrom(task, departments, defaultDepartment), ...(!task && mode === 'lead' && ledProjects.length === 1 ? { workstream: ledProjects[0] } : {}), ...(parent ? { workstream: parent.workstream, departmentId: parent.departmentId, priority: parent.priority, ownerId: mode === 'full' ? '' : me } : {}) });
  // A new task's typing is kept on this device until it's saved or cancelled, so it survives an accidental
  // close or refresh and comes back the next time "New task" opens.
  const draftKey = task ? '' : `task-draft:${me || 'me'}:${mode}${parent ? `:sub:${parent.id}` : ''}`;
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
  // New subtasks typed into this form; added under the task once it's saved.
  const [rows, setRows] = useState([]);
  const filledRows = rows.filter((row) => row.title.trim());
  const dirty = JSON.stringify(form) !== JSON.stringify(initial.current) || filledRows.length > 0;
  const canSplit = !parent && !task?.parentId && form.status !== 'Done' && task?.status !== 'Done' && Boolean(onAddSubtasks);
  const addRow = () => setRows((list) => [...list, { key: ++rowKey, title: '', ownerId: form.ownerId || me || '', due: '' }]);
  const setRow = (key, field, value) => setRows((list) => list.map((row) => row.key === key ? { ...row, [field]: value } : row));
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
  // Your own task: you set its start and due dates yourself.
  const selfTask = Boolean(me) && form.ownerId === me && (!task || task.ownerId === me);
  const [park, setPark] = useState(false);
  const committedMove = Boolean(task && (managing || selfTask) && task.acceptance === 'accepted' && task.due && form.due !== task.due && form.ownerId === task.ownerId);
  const forOther = form.ownerId && form.ownerId !== me && (!task || form.ownerId !== task.ownerId);
  async function submit(event) {
    event.preventDefault();
    if (form.assigned && form.due && form.due < form.assigned) { setError('Due date cannot be before the start date.'); return; }
    // Subtasks never finish after their main task.
    if (parent?.due && form.due && form.due > parent.due) { setError(`A subtask can’t be due after its main task (${formatDate(parent.due)}).`); return; }
    const lateRow = form.due && filledRows.find((row) => row.due && row.due > form.due);
    if (lateRow) { setError(`“${lateRow.title.trim()}” is due after the task itself (${formatDate(form.due)}). Subtasks must finish by the task’s due date.`); return; }
    const lateSub = form.due && subtasks.find((sub) => sub.status !== 'Done' && sub.due && sub.due > form.due);
    if (lateSub) { setError(`The subtask “${lateSub.title}” is due ${formatDate(lateSub.due)}, after this date. Move it first, or pick a later date.`); return; }
    if (form.status === 'Done' && task?.status !== 'Done' && !form.repeat && (managing || selfTask) && (!form.assigned || !form.due)) { setError('Add a start date and a due date before marking this Completed.'); return; }
    if (form.status === 'Done' && task?.status !== 'Done' && subtasks.some((sub) => sub.status !== 'Done')) { setError('Finish its subtasks first. The task is marked done by itself when the last one is.'); return; }
    if (filledRows.some((row) => !row.ownerId && !managing)) { setError('Choose who does each subtask.'); return; }
    setBusy(true); setError('');
    const reason = committedMove ? { dueReason: dueReason.trim() } : {};
    const parking = !task && !parent && park ? { parked: true } : {};
    const body = managing ? { ...form, ...reason, ...parking }
      : task ? { ...Object.fromEntries([...askKeys, ...(selfTask ? ['assigned'] : [])].map((key) => [key, form[key]])), ...reason } : { ...form, assigned: selfTask ? form.assigned : '', ...parking };
    try {
      const saved = await onSave(task?.id, { ...body, partners: form.partners.filter((id) => id !== form.ownerId), ...(task ? { version } : {}), ...(parent ? { parentId: parent.id } : {}) });
      forget();
      if (filledRows.length && saved) await onAddSubtasks(saved, filledRows);
      onClose();
    }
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
  const title = parent ? 'Add a subtask' : task ? (task.parentId ? 'Edit subtask' : managing ? 'Edit task' : 'Edit your ask') : managing ? 'Add a task' : 'Give someone a task';
  const subtitle = parent ? `Part of “${parent.title}”${parent.due ? `. It must be done by ${formatDate(parent.due)}, the main task’s due date.` : '.'}` : task?.parentId ? `Part of “${task.parentTitle}”.` : managing ? (task ? 'Keep the details and next step up to date.' : 'Say who it’s for and what happens next.') : 'They’ll accept it with a date they can commit to, or tell you why they can’t.';
  return <Modal wide title={title} subtitle={subtitle} onClose={discard} busy={busy} dirty={dirty}>
    <form className="task-form" onSubmit={submit}>
      {restored && <p className="draft-note full" role="status">We kept the task you hadn’t saved yet.<button type="button" className="link-button" onClick={() => { setForm(blank()); setRestored(false); }}>Start fresh</button></p>}
      <label className="full">Task<input name="title" value={form.title} onChange={change} placeholder="What needs to get done?" maxLength={200} required autoFocus /></label>
      {!parent && !task?.parentId && <label className="full bau-field">BAU (repeats every day)<select name="repeat" aria-label="BAU" value={form.repeat || ''} onChange={change}><option value="">No, a one-time task</option><option value="daily">Yes, BAU, it comes back every day</option>{['weekdays', 'mon-sat'].includes(form.repeat) && <option value={form.repeat}>Yes, BAU, {repeatLabel(form.repeat)}</option>}</select>{form.repeat ? <small>It shows on their dashboard every day, unticked. They tick it off for the day; tomorrow it starts fresh. Set BAU back to No to stop it.</small> : <small>Choose Yes for daily work like updating the attendance sheet.</small>}</label>}
      {task && <label>Department<select name="departmentId" aria-label="Department" value={form.departmentId} onChange={change} required>{departments.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>}
      {parent || task?.parentId ? <label>Project<input aria-label="Project" value={(parent || task).workstream || 'No project'} readOnly disabled /><small>A subtask stays in its main task’s project.</small></label>
        : mode === 'full'
        ? <label>Project<input name="workstream" aria-label="Project" value={form.workstream} onChange={change} list="workstreams" placeholder="No project" maxLength={80} /><datalist id="workstreams">{projects.map((value) => <option value={value} key={value} />)}</datalist></label>
        : <label>Project<select name="workstream" aria-label="Project" value={form.workstream} onChange={change} required={mode === 'lead'}>{mode === 'lead' ? <option value="" disabled>Choose a project you lead</option> : <option value="">No project</option>}{projectChoices.map((value) => <option value={value} key={value}>{value}{ledProjects.includes(value) && mode !== 'lead' ? ' (you lead)' : ''}</option>)}</select></label>}
      {(managing || !task) && <label>Status<select name="status" aria-label="Status" value={form.status} onChange={change}>{STATUSES.filter((value) => task || value !== WAITING).map((value) => <option key={value} value={value}>{statusLabel(value)}</option>)}</select>{task?.status === 'Done' && form.status !== 'Done' && <small>Saving reopens it and moves it back to Active.</small>}</label>}
      <label>Priority<select name="priority" aria-label="Priority" value={form.priority} onChange={change}>{PRIORITIES.map((value) => <option key={value} value={value}>{statusLabel(value)}</option>)}</select></label>
      <label className="full">{managing ? 'Assigned to' : 'Who should do this?'}<select name="ownerId" aria-label="Assigned to" value={form.ownerId} onChange={change} required={!managing} disabled={ownerLocked}>{managing ? <option value="">Unassigned</option> : <option value="" disabled>Choose a person</option>}{owners.map((item) => <option key={item.id} value={item.id}>{item.id === me ? `${item.name} (me)` : item.name}</option>)}</select>{forOther ? <small>They’ll be asked to accept it and commit to a date. You’ll be recorded as the person who gave it.</small> : form.ownerId && task && form.ownerId === task.ownerId ? <small>{task.assignedBy ? `Given by ${task.assignedBy}` : 'Who gave this wasn’t recorded.'}</small> : null}</label>
      {form.ownerId && <fieldset className="partner-picker full" disabled={ownerLocked}><legend>Working on it together with <span className="muted">(optional)</span></legend><div>{owners.filter((item) => item.id !== form.ownerId).map((item) => { const on = form.partners.includes(item.id); return <label key={item.id} className={`partner-chip ${on ? 'on' : ''}`}><input type="checkbox" checked={on} onChange={() => setForm((previous) => ({ ...previous, partners: on ? previous.partners.filter((id) => id !== item.id) : [...previous.partners, item.id] }))} />{item.id === me ? `${item.name} (me)` : item.name}</label>; })}</div><small>Everyone ticked sees this task on their own dashboard and can update it.</small></fieldset>}
      {(managing || selfTask) && <label>Start date<input name="assigned" type="date" value={form.assigned} onChange={change} /></label>}
      {!form.repeat && <label>{managing || selfTask ? 'Due date' : 'Needed by (optional)'}<input name="due" aria-label={managing || selfTask ? 'Due date' : 'Needed by'} type="date" value={form.due} min={form.assigned || undefined} max={parent?.due || undefined} onChange={change} />{parent?.due && <small>By {formatDate(parent.due)} at the latest.</small>}</label>}
      {committedMove && <label className="full">Why is the committed date moving?<input name="dueReason" aria-label="Why is the committed date moving?" value={dueReason} onChange={(event) => setDueReason(event.target.value)} required minLength={3} maxLength={500} placeholder="e.g. Client moved the review" /><small>{task.owner} committed to {formatDate(task.due)}. The change is counted and kept in the task’s history.</small></label>}
      {!task && !parent && form.status !== 'Done' && <label className="park-field full"><input type="checkbox" checked={park} onChange={(event) => setPark(event.target.checked)} /><span>Park for later<small>It goes straight to Parked for Later, out of today’s list and the counts, until you bring it back.</small></span></label>}
      <label className="full">Notes / next step<textarea name="notes" aria-label="Notes / next step" value={form.notes} onChange={change} rows={4} maxLength={10000} placeholder={managing ? 'What’s the latest? What happens next?' : 'Anything they need to know?'} /></label>
      {(subtasks.length > 0 || canSplit) && <fieldset className="subtask-editor full"><legend><ListChecks size={15} />Subtasks <span className="muted">{subtasks.length ? `${subtasks.filter((sub) => sub.status === 'Done').length} of ${subtasks.length} done. The task is done when all of them are.` : '(optional) Split the work into smaller tasks.'}</span></legend>
        {subtasks.length > 0 && <ul className="subtask-existing">{subtasks.map((sub) => <li key={sub.id}><CornerDownRight size={13} /><span>{sub.title}</span><small>{sub.owner || 'Unassigned'}{sub.due ? ` · due ${formatDate(sub.due)}` : ''}</small><span className={`status-label ${statusClass(sub.status)}`}>{statusLabel(sub.status)}</span></li>)}</ul>}
        {canSplit && rows.map((row, index) => <div className="subtask-new" key={row.key}><input aria-label={`Subtask ${index + 1}`} value={row.title} onChange={(event) => setRow(row.key, 'title', event.target.value)} placeholder="Subtask" maxLength={200} autoFocus={index === rows.length - 1} /><select aria-label={`Who does subtask ${index + 1}`} value={row.ownerId} onChange={(event) => setRow(row.key, 'ownerId', event.target.value)}>{managing ? <option value="">Unassigned</option> : <option value="" disabled>Who does it?</option>}{owners.map((item) => <option key={item.id} value={item.id}>{item.id === me ? `${item.name} (me)` : item.name}</option>)}</select><input type="date" aria-label={`Due date for subtask ${index + 1}`} value={row.due} max={form.due || undefined} onChange={(event) => setRow(row.key, 'due', event.target.value)} /><button type="button" className="icon-button" aria-label={`Remove subtask ${index + 1}`} onClick={() => setRows((list) => list.filter((item) => item.key !== row.key))}><X size={15} /></button></div>)}
        {canSplit && <button type="button" className="button small" onClick={addRow}><Plus size={14} />Add subtask</button>}
        {canSplit && form.due && rows.length > 0 && <small className="muted">Each subtask must be due by {formatDate(form.due)}.</small>}
      </fieldset>}
      {error && <div className="form-error full" role="alert">{error}{conflict && <button className="button small" type="button" disabled={busy} onClick={reload}>Load latest task</button>}</div>}
      <div className="form-actions full"><span className="muted">{managing ? 'Changes are shared with everyone.' : forOther ? 'They’ll see it under Requests for you.' : 'Changes are shared with everyone.'}</span><button type="button" className="button" onClick={discard} disabled={busy}>Cancel</button><button className="button primary" disabled={busy || conflict}>{busy ? 'Saving…' : parent ? (forOther && !managing ? 'Send subtask' : 'Add subtask') : !managing && !task && forOther ? 'Send' : 'Save task'}</button></div>
    </form>
  </Modal>;
}

export function TaskDetails({ task, onRestore, onClose, children }) {
  return <Modal title={task.title} subtitle={`${task.department}${task.workstream ? ` · ${task.workstream}` : ''}`} wide onClose={onClose}>
    {task.acceptance === 'pending' && task.owner && <p className="acceptance-note pending">Waiting for {task.owner} to accept{task.assignedBy ? ` (given by ${task.assignedBy})` : ''}.</p>}
    {task.acceptance === 'declined' && <p className="acceptance-note declined">{task.owner} declined{task.declineReason ? `: “${task.declineReason}”` : '.'}</p>}
    <div className="detail-grid"><div><span className={`status-label ${statusClass(task.status)}`}>{statusLabel(task.status)}</span></div><div className="detail-item"><Flag size={16} /><span>{task.priority} priority</span></div><Assignment task={task} /><div className="detail-item"><CalendarDays size={16} /><span>Started: {formatDate(task.assigned)}</span></div><div className="detail-item"><CalendarDays size={16} /><span>Due: {formatDate(task.due)}{task.dueTime && `, ${task.dueTime}`}{task.dueChanges > 0 && ` · moved ${task.dueChanges}×`}</span></div>{task.completedAt && <div className="detail-item completed-on"><CircleCheck size={16} /><span>Completed: {formatDateTime(task.completedAt)}</span></div>}</div>
    <section className="detail-notes"><span className="eyebrow">Notes / next step</span><p>{task.notes || 'No notes added yet.'}</p></section>{task.archivedAt && <div className="archived-note"><Archive size={16} /><span>Archived {formatDateTime(task.archivedAt)}{task.archivedBy && ` by ${task.archivedBy}`}. It is hidden from the active list, progress and reports{onRestore ? ' until you restore it.' : '.'}</span>{onRestore && <button className="button small" onClick={onRestore}>Restore task</button>}</div>}{children}<p className="muted detail-footer">Updated by {task.updatedBy} · {new Date(task.updatedAt).toLocaleString('en-IN')}</p>
  </Modal>;
}

// Assignees report progress on their own tasks: status and notes only.
// The dates a task still lacks, to send along when it's completed.
const missingDates = (task, dates) => ({ ...(task.assigned ? {} : { assigned: dates.assigned }), ...(task.due ? {} : { due: dates.due }) });

// Completing a task that has no dates yet: ask for them and finish it in one step.
export function FinishTask({ task, today, onSave, onClose }) {
  const [dates, setDates] = useState({ assigned: task.due && task.due < today ? task.due : today, due: task.assigned > today ? task.assigned : today });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key) => (event) => setDates((previous) => ({ ...previous, [key]: event.target.value }));
  async function submit(event) {
    event.preventDefault();
    setBusy(true); setError('');
    try { await onSave(task.id, { status: 'Done', ...missingDates(task, dates), version: task.version }); onClose(); }
    catch (error) { setError(error.message); setBusy(false); }
  }
  return <Modal title="Complete this task" subtitle={task.title} onClose={onClose} busy={busy}>
    <form className="task-form finish-form" onSubmit={submit}>
      <p className="muted full">A completed task needs a start and a due date. Check them and you’re done.</p>
      {!task.assigned && <label>Start date<input type="date" aria-label="Start date" value={dates.assigned} max={task.due || undefined} onChange={set('assigned')} required autoFocus /></label>}
      {!task.due && <label>Due date<input type="date" aria-label="Due date" value={dates.due} min={task.assigned || dates.assigned || undefined} onChange={set('due')} required /></label>}
      {error && <p className="form-error full" role="alert">{error}</p>}
      <div className="form-actions full"><button type="button" className="button" onClick={onClose} disabled={busy}>Cancel</button><button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Mark completed'}</button></div>
    </form>
  </Modal>;
}

export function UpdateTask({ task, onSave, onClose, onReload }) {
  const [form, setForm] = useState({ status: task.status, notes: task.notes });
  const [start, setStart] = useState({ status: task.status, notes: task.notes });
  const dirty = form.status !== start.status || form.notes !== start.notes;
  const [current, setCurrent] = useState(task);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [dates, setDates] = useState({ assigned: '', due: '' });
  const needsDates = form.status === 'Done' && current.status !== 'Done' && !current.repeat && (!current.assigned || !current.due);
  const change = (event) => setForm((previous) => ({ ...previous, [event.target.name]: event.target.value }));
  async function submit(event) {
    event.preventDefault();
    setBusy(true); setError('');
    try { await onSave(current.id, { ...form, ...(needsDates ? missingDates(current, dates) : {}), version: current.version }); onClose(); }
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
      {needsDates && !current.assigned && <label>Start date<input type="date" aria-label="Start date" value={dates.assigned} onChange={(event) => setDates((previous) => ({ ...previous, assigned: event.target.value }))} required /></label>}
      {needsDates && !current.due && <label>Due date<input type="date" aria-label="Due date" min={dates.assigned || current.assigned || undefined} value={dates.due} onChange={(event) => setDates((previous) => ({ ...previous, due: event.target.value }))} required /></label>}
      <label className="full">Notes / next step<textarea name="notes" aria-label="Notes / next step" value={form.notes} onChange={change} rows={4} maxLength={10000} placeholder="What did you do? Anything the others should know?" /></label>
      {error && <div className="form-error full" role="alert">{error}{conflict && <button className="button small" type="button" disabled={busy} onClick={reload}>Load latest task</button>}</div>}
      <div className="form-actions full"><span className="muted">Everyone on this task sees your update right away.</span><button type="button" className="button" onClick={onClose} disabled={busy}>Cancel</button><button className="button primary" disabled={busy || conflict}>{busy ? 'Saving…' : 'Save update'}</button></div>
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
