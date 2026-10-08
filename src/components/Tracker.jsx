import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search, Download, FileText, RefreshCw, SlidersHorizontal, UsersRound, Activity, LogOut, KeyRound, ChevronDown, ArrowUpRight, CircleCheck, CircleDashed, CircleAlert, Clock3, X, Pencil, Trash2, Eye, UserRoundCheck, Archive, ArchiveRestore, ListChecks, PartyPopper } from 'lucide-react';
import { api, downloadReport } from '../api.js';
import { STATUSES, statusClass, summarize } from '../../shared/constants.js';
import { Brand } from './Auth.jsx';
import TaskEditor, { TaskDetails, UpdateTask, DeleteTask, formatDate, formatDateTime } from './TaskEditor.jsx';
import Settings from './Settings.jsx';

const icons = { 'Not started': CircleDashed, 'In progress': Clock3, Blocked: CircleAlert, Done: CircleCheck };
const deptClass = (name) => ({ HR: 'hr', IT: 'it', Admin: 'admin' })[name] || 'other';
const initials = (name) => name.split(/\s+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join('').toUpperCase();
const cheers = ['Nice one!', 'Done and dusted.', 'One less thing to do.', 'Ticked off.', 'Great work!', 'Another one done.'];
const confettiColors = ['#a992c5', '#72a7a3', '#c2a574', '#86a788', '#d7eab4', '#6a96cd', '#e0a28f'];
// A fixed spread of pieces flung upwards from above the toast, then falling away.
const confetti = Array.from({ length: 26 }, (_, index) => {
  const angle = (-160 + Math.random() * 140) * Math.PI / 180;
  const distance = 110 + Math.random() * 120;
  return { '--x': `${Math.cos(angle) * distance}px`, '--y': `${Math.sin(angle) * distance}px`, '--r': `${Math.round(Math.random() * 720 - 360)}deg`, '--d': `${Math.round(Math.random() * 120)}ms`, '--c': confettiColors[index % confettiColors.length] };
});

export default function Tracker({ user, onLogout, onPassword }) {
  const [data, setData] = useState(null);
  const [dept, setDept] = useState('');
  const [status, setStatus] = useState('');
  const [attention, setAttention] = useState('');
  const [query, setQuery] = useState('');
  const [owner, setOwner] = useState('');
  const [view, setView] = useState('active');
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState('');
  const [celebration, setCelebration] = useState(0);
  const [editor, setEditor] = useState(null);
  const [details, setDetails] = useState(null);
  const [updating, setUpdating] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [settings, setSettings] = useState('');
  const [pending, setPending] = useState(new Set());
  const [exporting, setExporting] = useState('');
  const [lastSynced, setLastSynced] = useState(null);
  const request = useRef(0);
  const admin = user.role === 'admin';
  const assignee = user.role === 'assignee';
  const canUpdate = admin || assignee;
  const refresh = useCallback(async (quiet = false) => {
    const id = ++request.current;
    if (!quiet) setRefreshing(true);
    try {
      const next = await api('/tracker');
      if (id === request.current) { setData(next); setError(''); setLastSynced(new Date()); setDept((current) => current && !next.departments.some((item) => item.id === current) ? '' : current); setOwner((current) => current && current !== 'unassigned' && !next.owners.some((item) => item.id === current) ? '' : current); }
      return next;
    } catch (error) { if (id === request.current) setError(error.message); throw error; }
    finally { if (id === request.current) setRefreshing(false); }
  }, []);
  useEffect(() => {
    refresh().catch(() => {});
    const activeRefresh = () => { if (document.visibilityState === 'visible') refresh(true).catch(() => {}); };
    // Pause automatic reads for hidden tabs to keep free-tier usage small.
    const timer = setInterval(activeRefresh, 60000);
    window.addEventListener('focus', activeRefresh);
    window.addEventListener('online', activeRefresh);
    return () => { clearInterval(timer); window.removeEventListener('focus', activeRefresh); window.removeEventListener('online', activeRefresh); request.current++; };
  }, [refresh]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(''), 4500); return () => clearTimeout(timer); }, [toast]);
  useEffect(() => { if (!celebration) return; const timer = setTimeout(() => setCelebration(0), 1600); return () => clearTimeout(timer); }, [celebration]);
  async function save(id, body) {
    const before = id && data.tasks.find((task) => task.id === id);
    const result = await api(id ? `/tasks/${id}` : '/tasks', { method: id ? 'PATCH' : 'POST', body }).catch(async (error) => { if (error.status === 409) await refresh(true).catch(() => {}); throw error; });
    request.current++;
    setRefreshing(false);
    setData((current) => ({ ...current, tasks: id ? current.tasks.map((task) => task.id === id ? result.task : task) : [...current.tasks, result.task] }));
    // A change into or out of Done moves the task between folders, so say where it went.
    const finished = result.task.status === 'Done';
    if (finished && before && before.status !== 'Done') setCelebration((count) => count + 1);
    setToast(before && (before.status === 'Done') !== finished ? (finished ? `${cheers[Math.floor(Math.random() * cheers.length)]} Task moved to Done.` : 'Task reopened and moved back to Active.') : id ? 'Task updated.' : finished ? 'Task added under Done.' : 'Task added.');
  }
  async function changeStatus(task, value) {
    setPending((previous) => new Set(previous).add(task.id));
    try { await save(task.id, { status: value, version: task.version }); }
    catch (error) { setToast(error.message); }
    finally { setPending((previous) => { const next = new Set(previous); next.delete(task.id); return next; }); }
  }
  async function setArchived(task, archive) {
    setPending((previous) => new Set(previous).add(task.id));
    try {
      const result = await api(`/tasks/${task.id}/${archive ? 'archive' : 'restore'}`, { method: 'POST', body: { version: task.version } }).catch(async (error) => { if (error.status === 409) await refresh(true).catch(() => {}); throw error; });
      request.current++;
      setRefreshing(false);
      setData((current) => ({ ...current, tasks: current.tasks.map((item) => item.id === task.id ? result.task : item) }));
      setToast(archive ? 'Task archived. You can find it under Archived.' : result.task.status === 'Done' ? 'Task restored to Done.' : 'Task restored to the active list.');
    } catch (error) { setToast(error.message); }
    finally { setPending((previous) => { const next = new Set(previous); next.delete(task.id); return next; }); }
  }
  async function remove(task) {
    await api(`/tasks/${task.id}`, { method: 'DELETE', body: { version: task.version } }).catch(async (error) => { if (error.status === 409) await refresh(true).catch(() => {}); throw error; });
    request.current++;
    setRefreshing(false);
    setData((current) => ({ ...current, tasks: current.tasks.filter((item) => item.id !== task.id) }));
    setToast('Task deleted.');
  }
  async function exportFile(format) {
    setExporting(format);
    try { await downloadReport(format, dept, data.today); setToast(format === 'csv' ? 'Excel CSV downloaded.' : 'PDF report downloaded.'); }
    catch (error) { setToast(error.message); }
    finally { setExporting(''); }
  }
  // Archived tasks stay in the system but leave the active list, progress and reports.
  const live = useMemo(() => (data?.tasks || []).filter((task) => !task.archivedAt), [data]);
  const current = useMemo(() => live.filter((task) => !dept || task.departmentId === dept), [live, dept]);
  const archived = useMemo(() => (data?.tasks || []).filter((task) => task.archivedAt && (!dept || task.departmentId === dept)), [data, dept]);
  // Done tasks leave the active list for their own folder but still count towards progress and reports.
  const open = current.filter((task) => task.status !== 'Done');
  const done = current.filter((task) => task.status === 'Done');
  const folders = [{ id: 'active', name: 'Active', Icon: ListChecks, tasks: open }, { id: 'done', name: 'Done', Icon: CircleCheck, tasks: done }, ...(assignee ? [] : [{ id: 'archived', name: 'Archived', Icon: Archive, tasks: archived }])];
  const inArchive = view === 'archived';
  const scoped = (folders.find((folder) => folder.id === view) || folders[0]).tasks;
  const summary = summarize(current, data?.today || '');
  const shown = scoped.filter((task) => (!status || task.status === status) && (!owner || (owner === 'unassigned' ? !task.ownerId : task.ownerId === owner)) && (!attention || (attention === 'overdue' ? task.status !== 'Done' && task.due && task.due < data.today : task.status !== 'Done' && !task.due)) && (!query.trim() || [task.title, task.department, task.workstream, task.owner, task.assignedBy, task.notes].join(' ').toLowerCase().includes(query.trim().toLowerCase())));
  const groups = new Map();
  for (const task of shown) { if (!groups.has(task.workstream)) groups.set(task.workstream, []); groups.get(task.workstream).push(task); }
  // Active and Done each hold part of a workstream, so its count covers the whole workstream.
  const progress = new Map();
  for (const task of inArchive ? shown : current) { const count = progress.get(task.workstream) || { done: 0, total: 0 }; count.total++; if (task.status === 'Done') count.done++; progress.set(task.workstream, count); }
  const filters = status || attention || query || owner;
  const openFolder = (id) => { setView(id); if (id !== 'active') { setStatus(''); setAttention(''); } };
  const allDone = view === 'active' && !open.length && done.length > 0;
  const [emptyTitle, emptyText] = filters ? ['No tasks match these filters.', 'Try another search or clear the filters.']
    : inArchive ? ['Nothing archived yet.', 'Archive tasks that are no longer needed. They stay here and can be restored any time.']
    : view === 'done' ? ['Nothing done yet.', 'Tasks move here when their status is set to Done.']
    : allDone ? ['All done here.', `Every ${assignee ? 'task assigned to you' : 'task'} is finished. You’ll find them under Done.`]
    : assignee ? ['Nothing assigned to you yet.', 'Tasks HR assigns to you will appear here.'] : ['A fresh start.', 'Add your first task to get this department moving.'];
  return <>
    <header className="topbar"><div className="topbar-inner"><a className="brand-link" href="/" aria-label="fabrIQ Setup Tracker home"><Brand /></a><span className="app-name">Setup Tracker</span><div className="account-area"><span className="access-tag">{admin ? <><SlidersHorizontal size={13} /> HR admin</> : assignee ? <><UserRoundCheck size={13} /> Assignee</> : <><Eye size={13} /> Viewer</>}</span><details className="account-menu"><summary><span className="avatar">{initials(user.name)}</span><span className="account-name">{user.name}</span><ChevronDown size={14} /></summary><div className="account-dropdown"><span className="dropdown-email">{user.email}</span><button onClick={onPassword}><KeyRound size={16} />Change password</button><button onClick={onLogout}><LogOut size={16} />Sign out</button></div></details></div></div></header>
    <main className="workspace"><section className="page-heading"><div><span className="eyebrow">The workplace, in the works</span><h1>Let’s get set up.</h1></div>{!assignee && <div className="heading-actions"><button className="button" onClick={() => exportFile('csv')} disabled={!data || Boolean(exporting)}><Download size={16} />{exporting === 'csv' ? 'Preparing…' : 'Excel CSV'}</button><button className="button" onClick={() => exportFile('pdf')} disabled={!data || Boolean(exporting)}><FileText size={16} />{exporting === 'pdf' ? 'Preparing…' : 'Download report'}</button></div>}</section>
      {error && <div className="connection-error" role="alert"><CircleAlert size={17} /><span>{error}{data && ' Showing the last loaded tasks.'}</span><button className="button small" onClick={() => refresh().catch(() => {})}>Retry</button></div>}
      {!data ? <div className="empty-state">{!error && <><span className="spinner" /><p>Loading your tasks…</p></>}</div> : <>
        <nav className="department-tabs" aria-label="Filter by department">{[{ id: '', name: 'All departments' }, ...data.departments.filter((item) => !assignee || data.tasks.some((task) => task.departmentId === item.id))].map((item) => { const list = item.id ? live.filter((task) => task.departmentId === item.id) : live; return <button className={`department-tab ${dept === item.id ? 'selected' : ''}`} aria-pressed={dept === item.id} key={item.id} onClick={() => { setDept(item.id); setStatus(''); setAttention(''); }}><span className={`department-dot ${deptClass(item.name)}`} /><span>{item.name}</span><span className="tab-count">{list.filter((task) => task.status === 'Done').length}/{list.length}</span></button>; })}</nav>
        <section className="dashboard" aria-label="Progress summary"><div className="completion-card"><div className="completion-top"><span className="eyebrow">Overall progress</span><span className="tiny-muted">{dept ? data.departments.find((item) => item.id === dept)?.name : 'All departments'}</span></div><div className="completion-number">{summary.percent}<span>%</span><span className="completion-mark"><ArrowUpRight size={24} /></span></div><p>{summary.total && summary.done === summary.total ? `All ${summary.total} ${summary.total === 1 ? 'task' : 'tasks'} completed. Brilliant work!` : `${summary.done} of ${summary.total} tasks completed`}</p><div className="progress-track" role="progressbar" aria-label="Tasks completed" aria-valuenow={summary.percent} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${summary.percent}%` }} /></div></div><div className="status-cards">{STATUSES.map((value) => { const Icon = icons[value]; const folder = value === 'Done'; const selected = folder ? view === 'done' : status === value; return <button key={value} className={`status-card ${statusClass(value)} ${selected ? 'selected' : ''}`} aria-pressed={selected} onClick={() => { if (folder) openFolder(selected ? 'active' : 'done'); else { setStatus(selected ? '' : value); setAttention(''); setView('active'); } }}><span className="status-card-top"><Icon size={18} /><span>{value}</span></span><strong>{summary.counts[value]}</strong><span className="status-card-hint">{selected ? folder ? 'Back to active' : 'Clear filter' : 'View tasks'}<ArrowUpRight size={13} /></span></button>; })}</div></section>
        {(summary.overdue > 0 || summary.missingDue > 0) && <div className="attention-band"><CircleAlert size={16} /><span>A little attention needed</span>{summary.overdue > 0 && <button className={attention === 'overdue' ? 'active' : ''} aria-pressed={attention === 'overdue'} onClick={() => { setAttention(attention === 'overdue' ? '' : 'overdue'); setStatus(''); setView('active'); }}>{summary.overdue} overdue {summary.overdue === 1 ? 'task' : 'tasks'}<ArrowUpRight size={13} /></button>}{summary.missingDue > 0 && <button className={attention === 'missing' ? 'active' : ''} aria-pressed={attention === 'missing'} onClick={() => { setAttention(attention === 'missing' ? '' : 'missing'); setStatus(''); setView('active'); }}>{summary.missingDue} open without a due date<ArrowUpRight size={13} /></button>}</div>}
        <section className="task-section"><div className="section-heading"><div><h2>{inArchive ? 'Archived tasks' : view === 'done' ? 'Completed tasks' : assignee ? 'Your assigned tasks' : 'Your task list'} <span>{scoped.length}</span></h2><p>{inArchive ? 'Kept for the record, out of the way. Restore a task to bring it back.' : view === 'done' ? `Finished and still counted in progress.${canUpdate ? ' Change the status to reopen a task.' : ''}` : admin ? 'Small steps. A ready workplace.' : assignee ? 'Update the status when you finish a task.' : 'Follow progress across the setup workstreams.'}</p></div>{admin && view === 'active' && <button className="button primary" onClick={() => setEditor({ task: null })}><Plus size={17} />Add task</button>}</div>
          <div className="folder-tabs" role="group" aria-label="Task folders">{folders.map(({ id, name, Icon, tasks }) => <button key={id} className={view === id ? 'selected' : ''} aria-pressed={view === id} onClick={() => openFolder(id)}><Icon size={15} />{name}<span>{tasks.length}</span></button>)}</div><div className="task-toolbar"><div className="search-field"><Search size={17} /><input type="search" placeholder="Search tasks, people or notes…" aria-label="Search tasks" value={query} onChange={(event) => setQuery(event.target.value)} /></div>{!assignee && <select className="owner-filter" aria-label="Filter by assignee" value={owner} onChange={(event) => setOwner(event.target.value)}><option value="">Everyone</option><option value="unassigned">Unassigned</option>{data.owners.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select>}<button className={`icon-button ${refreshing ? 'refreshing' : ''}`} aria-label="Refresh tasks" title="Refresh tasks" disabled={refreshing} onClick={() => refresh().catch(() => {})}><RefreshCw size={17} /></button>{admin && <button className="button small" onClick={() => setSettings('catalog')}><SlidersHorizontal size={15} /><span>Departments & people</span></button>}</div>
          {filters && <div className="active-filters"><span>Showing {shown.length} of {scoped.length} tasks{status && ` · ${status}`}{attention && ` · ${attention === 'overdue' ? 'Overdue' : 'Missing due date'}`}</span><button onClick={() => { setStatus(''); setAttention(''); setQuery(''); setOwner(''); }}><X size={13} />Clear filters</button></div>}
          <div className="task-groups">{[...groups].map(([name, tasks]) => <section className="workstream" key={name}><div className="workstream-heading"><h3>{name}</h3><span>{progress.get(name).done} of {progress.get(name).total} done</span><span className="heading-line" /></div><div className="task-list">{tasks.map((task) => <TaskRow key={task.id} task={task} admin={admin} canUpdate={canUpdate} today={data.today} pending={pending.has(task.id)} onStatus={(status) => changeStatus(task, status)} onOpen={() => task.archivedAt ? setDetails(task) : admin ? setEditor({ task }) : assignee ? setUpdating(task) : setDetails(task)} onArchive={() => setArchived(task, !task.archivedAt)} onDelete={() => setDeleting(task)} />)}</div></section>)}{!shown.length && <div className={`empty-state ${allDone ? 'all-done' : ''}`}>{allDone ? <PartyPopper size={30} /> : <CircleCheck size={30} />}<h3>{emptyTitle}</h3><p>{emptyText}</p>{filters ? <button className="button" onClick={() => { setStatus(''); setAttention(''); setQuery(''); setOwner(''); }}>Clear filters</button> : allDone ? <button className="button" onClick={() => openFolder('done')}><CircleCheck size={16} />View done tasks</button> : admin && view === 'active' && <button className="button primary" onClick={() => setEditor({ task: null })}><Plus size={16} />Add task</button>}</div>}</div>
        </section><footer className="workspace-footer"><span><span className={`sync-dot ${error ? 'offline' : ''}`} />{error ? 'Connection needs attention' : `Shared workspace · Updated ${lastSynced?.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) || 'just now'}`}<span className="footer-refresh"> · Refreshes every minute while open</span></span>{admin && <div><button onClick={() => setSettings('users')}><UsersRound size={14} />Manage access</button><button onClick={() => setSettings('activity')}><Activity size={14} />Activity log</button></div>}</footer>
      </>}
    </main>
    {editor && data && <TaskEditor key={editor.task?.id || 'new'} task={editor.task} departments={data.departments} owners={data.owners} workstreams={[...new Set(data.tasks.map((task) => task.workstream))]} defaultDepartment={dept} onSave={save} onClose={() => setEditor(null)} onReload={async (id) => (await refresh(true)).tasks.find((task) => task.id === id)} />}
    {updating && data && <UpdateTask key={updating.id} task={data.tasks.find((task) => task.id === updating.id) || updating} onSave={save} onClose={() => setUpdating(null)} onReload={async (id) => (await refresh(true)).tasks.find((task) => task.id === id)} />}
    {details && (() => { const task = data?.tasks.find((item) => item.id === details.id) || details; return <TaskDetails task={task} onRestore={admin && task.archivedAt ? async () => { await setArchived(task, false); setDetails(null); } : undefined} onClose={() => setDetails(null)} />; })()}
    {deleting && <DeleteTask task={deleting} onDelete={remove} onClose={() => setDeleting(null)} />}
    {settings && data && <Settings initialTab={settings} user={user} data={data} onRefresh={() => refresh(true)} onClose={() => setSettings('')} onToast={setToast} />}
    {celebration > 0 && <div className="confetti" key={celebration} aria-hidden="true">{confetti.map((piece, index) => <span key={index} style={piece} />)}</div>}
    {toast && <div className="toast" role="status">{toast}<button aria-label="Dismiss notification" onClick={() => setToast('')}><X size={16} /></button></div>}
  </>;
}

function TaskRow({ task, admin, canUpdate, today, pending, onStatus, onOpen, onArchive, onDelete }) {
  const archived = Boolean(task.archivedAt);
  const editable = canUpdate && !archived;
  const open = !archived && task.status !== 'Done';
  const overdue = open && task.due && task.due < today;
  const dueSoon = open && task.due && task.due >= today && (Date.parse(task.due) - Date.parse(today)) / 86400000 <= 3;
  return <article className={`task-row ${task.status === 'Done' ? 'is-done' : ''} ${admin ? 'with-archive' : ''}`}><div className="task-copy"><button className="task-title" onClick={onOpen}>{task.title}</button><div className="task-meta"><span className={`dept-badge ${deptClass(task.department)}`}>{task.department}</span><span className={`priority ${task.priority.toLowerCase()}`}>{task.priority === 'High' && <span>↑</span>}{task.priority} priority</span>{task.notes && <span className="notes-preview" title={task.notes}>{task.notes}</span>}</div></div><div className="task-owner" title={task.owner ? `Assigned to ${task.owner}${task.assignedBy ? ` by ${task.assignedBy}` : ''}` : 'Not assigned yet'}><span className="owner-avatar">{task.owner ? initials(task.owner) : '–'}</span><span>{task.owner || 'Unassigned'}</span></div><div className={`task-due ${overdue ? 'overdue' : dueSoon ? 'soon' : ''}`}><span>{task.due ? formatDate(task.due) : 'No due date'}</span>{archived ? <small>Archived {formatDateTime(task.archivedAt)}</small> : overdue ? <small>Overdue</small> : dueSoon ? <small>{task.due === today ? 'Due today' : 'Due soon'}</small> : task.assigned ? <small>Assigned {formatDate(task.assigned)}</small> : <small>Due date</small>}</div>{editable ? <select className={`status-select ${statusClass(task.status)}`} value={task.status} aria-label={`Status for ${task.title}`} disabled={pending} onChange={(event) => onStatus(event.target.value)}>{STATUSES.map((status) => <option key={status}>{status}</option>)}</select> : <span className={`status-label ${statusClass(task.status)}`}>{task.status}</span>}<div className="task-actions"><button className="icon-button" onClick={onOpen} aria-label={`${archived ? 'View' : admin ? 'Edit' : canUpdate ? 'Update' : 'View'} ${task.title}`} title={archived ? 'View details' : admin ? 'Edit task' : canUpdate ? 'Update task' : 'View details'}>{editable ? <Pencil size={15} /> : <Eye size={16} />}</button>{admin && <button className="icon-button" onClick={onArchive} disabled={pending} aria-label={`${archived ? 'Restore' : 'Archive'} ${task.title}`} title={archived ? 'Restore task' : 'Archive task'}>{archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}</button>}{admin && <button className="icon-button delete-action" onClick={onDelete} aria-label={`Delete ${task.title}`} title="Delete task"><Trash2 size={15} /></button>}</div></article>;
}
