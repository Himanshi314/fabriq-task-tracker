import { useState } from 'react';
import { Hourglass, CircleCheck, Plus } from 'lucide-react';
import Modal from './Modal.jsx';
import { formatDateTime } from './TaskEditor.jsx';

// Who a task is waiting on and why. The task's person (or an HR admin) adds them and resolves
// them once unblocked; resolved ones stay listed as the record. Nothing here is deleted.
export default function Dependencies({ task, dependencies, owners, canEdit, onAdd, onResolve, onClose }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resolving, setResolving] = useState('');
  const [note, setNote] = useState('');
  const open = dependencies.filter((item) => !item.resolvedAt);
  const resolved = dependencies.filter((item) => item.resolvedAt);
  const waitingIds = new Set(open.map((item) => item.waitingOnId));
  const choices = owners.filter((item) => item.id !== task.ownerId && !waitingIds.has(item.id));
  const canAdd = canEdit && !task.archivedAt && task.status !== 'Done' && Boolean(task.ownerId);

  async function run(action) {
    setBusy(true); setError('');
    try { await action(); return true; }
    catch (error) { setError(error.message); return false; }
    finally { setBusy(false); }
  }
  async function add(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    if (await run(() => onAdd(task, { ownerId: fields.get('ownerId'), reason: fields.get('reason').trim() }))) form.reset();
  }
  async function resolve(item) {
    if (await run(() => onResolve(item, { note: note.trim() }))) { setResolving(''); setNote(''); }
  }

  return <Modal wide title="Waiting on" subtitle={`${task.title}${task.owner ? ` · ${task.owner}` : ''}`} onClose={onClose} busy={busy}>
    {open.length ? <ul className="dependency-list">{open.map((item) => <li key={item.id} className="dependency-item">
      <Hourglass size={16} className="dependency-icon" />
      <div className="dependency-copy">
        <strong>{item.waitingOn}</strong>
        <p>{item.reason}</p>
        <small>Added by {item.createdBy || 'someone'} · {formatDateTime(item.createdAt)}</small>
        {resolving === item.id && <div className="dependency-resolve">
          <input aria-label="What happened (optional)" placeholder="What happened? (optional)" value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} autoFocus />
          <button type="button" className="button small" disabled={busy} onClick={() => { setResolving(''); setNote(''); }}>Cancel</button>
          <button type="button" className="button small primary" disabled={busy} onClick={() => resolve(item)}>{busy ? 'Saving…' : 'Mark resolved'}</button>
        </div>}
      </div>
      {canEdit && resolving !== item.id && <button type="button" className="button small" disabled={busy} onClick={() => { setResolving(item.id); setNote(''); setError(''); }}><CircleCheck size={14} />Resolve</button>}
    </li>)}</ul> : <p className="dependency-empty">Not waiting on anyone.</p>}

    {canAdd && <form className="task-form dependency-form" onSubmit={add}>
      <label>Waiting on<select name="ownerId" aria-label="Waiting on" required defaultValue=""><option value="" disabled>Choose a person</option>{choices.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
      <label className="full">Why<textarea name="reason" aria-label="Why" rows={2} minLength={3} maxLength={500} required placeholder="e.g. Need the final copy for the home page" /></label>
      <div className="form-actions full"><span className="muted">They’ll see this as waiting on them.</span><button className="button primary" disabled={busy || !choices.length}><Plus size={15} />{busy ? 'Adding…' : 'Add'}</button></div>
    </form>}
    {canEdit && !canAdd && <p className="muted dependency-note">{task.archivedAt ? 'Restore this task to add what it is waiting on.' : task.status === 'Done' ? 'This task is done. Reopen it to add what it is waiting on.' : 'Assign this task to someone first.'}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}

    {resolved.length > 0 && <details className="dependency-history"><summary>Resolved ({resolved.length})</summary><ul className="dependency-list">{resolved.map((item) => <li key={item.id} className="dependency-item resolved">
      <CircleCheck size={16} className="dependency-icon" />
      <div className="dependency-copy"><strong>{item.waitingOn}</strong><p>{item.reason}</p><small>Resolved by {item.resolvedBy || 'someone'} · {formatDateTime(item.resolvedAt)}{item.resolution && ` · “${item.resolution}”`}</small></div>
    </li>)}</ul></details>}
  </Modal>;
}
