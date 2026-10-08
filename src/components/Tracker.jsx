import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search, Download, FileText, RefreshCw, SlidersHorizontal, UsersRound, Activity, LogOut, KeyRound, ChevronDown, ArrowUpRight, CircleCheck, CircleDashed, CircleAlert, Clock3, X, Pencil, Trash2, Eye, UserRoundCheck, Archive, ArchiveRestore, ListChecks } from 'lucide-react';
import { api, downloadReport } from '../api.js';
import { STATUSES, statusClass, summarize } from '../../shared/constants.js';
import { Brand } from './Auth.jsx';
import TaskEditor, { TaskDetails, UpdateTask, DeleteTask, formatDate, formatDateTime } from './TaskEditor.jsx';
import Settings from './Settings.jsx';

const icons = { 'Not started': CircleDashed, 'In progress': Clock3, Blocked: CircleAlert, Done: CircleCheck };
const deptClass = (name) => ({ HR: 'hr', IT: 'it', Admin: 'admin' })[name] || 'other';
const initials = (name) => name.split(/\s+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join('').toUpperCase();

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
  async function save(id, body) {
    const result = await api(id ? `/tasks/${id}` : '/tasks', { method: id ? 'PATCH' : 'POST', body }).catch(async (error) => { if (error.status === 409) await refresh(true).catch(() => {}); throw error; });
    request.current++;
    setRefreshing(false);
    setData((current) => ({ ...current, tasks: id ? current.tasks.map((task) => task.id === id ? result.task : task) : [...current.tasks, result.task] }));
    setToast(id ? 'Task updated.' : 'Task added.');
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
      setToast(archive ? 'Task archived. You can find it under Archived.' : 'Task restored to the active list.');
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
  const active = useMemo(() => live.filter((task) => !dept || task.departmentId === dept), [live, dept]);
  const archived = useMemo(() => (data?.tasks || []).filter((task) => task.archivedAt && (!dept || task.departmentId === dept)), [data, dept]);
  const inArchive = view === 'archived';
  const scoped = inArchive ? archived : active;
  const summary = summarize(active, data?.today || '');
  const shown = scoped.filter((task) => (!status || task.status === status) && (!owner || (owner === 'unassigned' ? !task.ownerId : task.ownerId === owner)) && (!attention || (attention === 'overdue' ? task.status !== 'Done' && task.due && task.due < data.today : task.status !== 'Done' && !task.due)) && (!query.trim() || [task.title, task.department, task.workstream, task.owner, task.assignedBy, task.notes].join(' ').toLowerCase().includes(query.trim().toLowerCase())));
  const groups = new Map();
  for (const task of shown) { if (!groups.has(task.workstream)) groups.set(task.workstream, []); groups.get(task.workstream).push(task); }
  const filters = status || attention || query || owner;
  return <>
    <header className="topbar"><div className="topbar-inner"><a className="brand-link" href="/" aria-label="fabrIQ Setup Tracker home"><Brand /></a><span className="app-name">Setup Tracker</span><div className="account-area"><span className="access-tag">{admin ? <><SlidersHorizontal size={13} /> HR admin</> : assignee ? <><UserRoundCheck size={13} /> Assignee</> : <><Eye size={13} /> Viewer</>}</span><details className="account-menu"><summary><span className="avatar">{initials(user.name)}</span><span className="account-name">{user.name}</span><ChevronDown size={14} /></summary><div className="account-dropdown"><span className="dropdown-email">{user.email}</span><button onClick={onPassword}><KeyRound size={16} />Change password</button><button onClick={onLogout}><LogOut size={16} />Sign out</button></div></details></div></div></header>
    <main className="workspace"><section className="page-heading"><div><span className="eyebrow">The workplace, in the works</span><h1>Let’s get set up.</h1></div>{!assignee && <div className="heading-actions"><button className="button" onClick={() => exportFile('csv')} disabled={!data || Boolean(exporting)}><Download size={16} />{exporting === 'csv' ? 'Preparing…' : 'Excel CSV'}</button><button className="button" onClick={() => exportFile('pdf')} disabled={!data || Boolean(exporting)}><FileText size={16} />{exporting === 'pdf' ? 'Preparing…' : 'Download report'}</button></div>}</section>
      {error && <div className="connection-error" role="alert"><CircleAlert size={17} /><span>{error}{data && ' Showing the last loaded tasks.'}</span><button className="button small" onClick={() => refresh().catch(() => {})}>Retry</button></div>}
      {!data ? <div className="empty-state">{!error && <><span className="spinner" /><p>Loading your tasks…</p></>}</div> : <>
        <nav className="department-tabs" aria-label="Filter by department">{[{ id: '', name: 'All departments' }, ...data.departments.filter((item) => !assignee || data.tasks.some((task) => task.departmentId === item.id))].map((item) => { const list = item.id ? live.filter((task) => task.departmentId === item.id) : live; return <button className={`department-tab ${dept === item.id ? 'selected' : ''}`} aria-pressed={dept === item.id} key={item.id} onClick={() => { setDept(item.id); setStatus(''); setAttention(''); }}><span className={`department-dot ${deptClass(item.name)}`} /><span>{item.name}</span><span className="tab-count">{list.filter((task) => task.status === 'Done').length}/{list.length}</span></button>; })}</nav>
        <section className="dashboard" aria-label="Progress summary"><div className="completion-card"><div className="completion-top"><span className="eyebrow">Overall progress</span><span className="tiny-muted">{dept ? data.departments.find((item) => item.id === dept)?.name : 'All departments'}</span></div><div className="completion-number">{summary.percent}<span>%</span><span className="completion-mark"><ArrowUpRight size={24} /></span></div><p>{summary.done} of {summary.total} tasks completed</p><div className="progress-track" role="progressbar" aria-label="Tasks completed" aria-valuenow={summary.percent} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${summary.percent}%` }} /></div></div><div className="status-cards">{STATUSES.map((value) => { const Icon = icons[value]; return <button key={value} className={`status-card ${statusClass(value)} ${status === value ? 'selected' : ''}`} aria-pressed={status === value} onClick={() => { setStatus(status === value ? '' : value); setAttention(''); setView('active'); }}><span className="status-card-top"><Icon size={18} /><span>{value}</span></span><strong>{summary.counts[value]}</strong><span className="status-card-hint">{status === value ? 'Clear filter' : 'View tasks'}<ArrowUpRight size={13} /></span></button>; })}</div></section>
        {(summary.overdue > 0 || summary.missingDue > 0) && <div className="attention-band"><CircleAlert size={16} /><span>A little attention needed</span>{summary.overdue > 0 && <button className={attention === 'overdue' ? 'active' : ''} aria-pressed={attention === 'overdue'} onClick={() => { setAttention(attention === 'overdue' ? '' : 'overdue'); setStatus(''); setView('active'); }}>{summary.overdue} overdue {summary.overdue === 1 ? 'task' : 'tasks'}<ArrowUpRight size={13} /></button>}{summary.missingDue > 0 && <button className={attention === 'missing' ? 'active' : ''} aria-pressed={attention === 'missing'} onClick={() => { setAttention(attention === 'missing' ? '' : 'missing'); setStatus(''); setView('active'); }}>{summary.missingDue} open without a due date<ArrowUpRight size={13} /></button>}</div>}
        <section className="task-section"><div className="section-heading"><div><h2>{inArchive ? 'Archived tasks' : assignee ? 'Your assigned tasks' : 'Your task list'} <span>{scoped.length}</span></h2><p>{inArchive ? 'Kept for the record, out of the way. Restore a task to bring it back.' : admin ? 'Small steps. A ready workplace.' : assignee ? 'Update the status when you finish a task.' : 'Follow progress across the setup workstreams.'}</p></div>{admin && !inArchive && <button className="button primary" onClick={() => setEditor({ task: null })}><Plus size={17} />Add task</button>}</div>
          {!assignee && <div className="folder-tabs" role="group" aria-label="Task folders"><button className={inArchive ? '' : 'selected'} aria-pressed={!inArchive} onClick={() => setView('active')}><ListChecks size={15} />Active<span>{active.length}</span></button><button className={inArchive ? 'selected' : ''} aria-pressed={inArchive} onClick={() => { setView('archived'); setStatus(''); setAttention(''); }}><Archive size={15} />Archived<span>{archived.length}</span></button></div>}<div className="task-toolbar"><div className="search-field"><Search size={17} /><input type="search" placeholder="Search tasks, people or notes…" aria-label="Search tasks" value={query} onChange={(event) => setQuery(event.target.value)} /></div>{!assignee && <select className="owner-filter" aria-label="Filter by assignee" value={owner} onChange={(event) => setOwner(event.target.value)}><option value="">Everyone</option><option value="unassigned">Unassigned</option>{data.owners.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select>}<button className={`icon-button ${refreshing ? 'refreshing' : ''}`} aria-label="Refresh tasks" title="Refresh tasks" disabled={refreshing} onClick={() => refresh().catch(() => {})}><RefreshCw size={17} /></button>{admin && <button className="button small" onClick={() => setSettings('catalog')}><SlidersHorizontal size={15} /><span>Departments & people</span></button>}</div>
          {filters && <div className="active-filters"><span>Showing {shown.length} of {scoped.length} tasks{status && ` · ${status}`}{attention && ` · ${attention === 'overdue' ? 'Overdue' : 'Missing due date'}`}</span><button onClick={() => { setStatus(''); setAttention(''); setQuery(''); setOwner(''); }}><X size={13} />Clear filters</button></div>}
          <div className="task-groups">{[...groups].map(([name, tasks]) => <section className="workstream" key={name}><div className="workstream-heading"><h3>{name}</h3><span>{tasks.filter((task) => task.status === 'Done').length} of {tasks.length} done</span><span className="heading-line" /></div><div className="task-list">{tasks.map((task) => <TaskRow key={task.id} task={task} admin={admin} canUpdate={canUpdate} today={data.today} pending={pending.has(task.id)} onStatus={(status) => changeStatus(task, status)} onOpen={() => task.archivedAt ? setDetails(task) : admin ? setEditor({ task }) : assignee ? setUpdating(task) : setDetails(task)} onArchive={() => setArchived(task, !task.archivedAt)} onDelete={() => setDeleting(task)} />)}</div></section>)}{!shown.length && <div className="empty-state"><CircleCheck size={30} /><h3>{filters ? 'No tasks match these filters.' : inArchive ? 'Nothing archived yet.' : assignee ? 'Nothing assigned to you yet.' : 'A fresh start.'}</h3><p>{filters ? 'Try another search or clear the filters.' : inArchive ? 'Archive tasks that are no longer needed. They stay here and can be restored any time.' : assignee ? 'Tasks HR assigns to you will appear here.' : 'Add your first task to get this department moving.'}</p>{filters ? <button className="button" onClick={() => { setStatus(''); setAttention(''); setQuery(''); setOwner(''); }}>Clear filters</button> : admin && !inArchive && <button className="button primary" onClick={() => setEditor({ task: null })}><Plus size={16} />Add task</button>}</div>}</div>
        </section><footer className="workspace-footer"><span><span className={`sync-dot ${error ? 'offline' : ''}`} />{error ? 'Connection needs attention' : `Shared workspace · Updated ${lastSynced?.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) || 'just now'}`}<span className="footer-refresh"> · Refreshes every minute while open</span></span>{admin && <div><button onClick={() => setSettings('users')}><UsersRound size={14} />Manage access</button><button onClick={() => setSettings('activity')}><Activity size={14} />Activity log</button></div>}</footer>
      </>}
    </main>
    {editor && data && <TaskEditor key={editor.task?.id || 'new'} task={editor.task} departments={data.departments} owners={data.owners} workstreams={[...new Set(data.tasks.map((task) => task.workstream))]} defaultDepartment={dept} onSave={save} onClose={() => setEditor(null)} onReload={async (id) => (await refresh(true)).tasks.find((task) => task.id === id)} />}
    {updating && data && <UpdateTask key={updating.id} task={data.tasks.find((task) => task.id === updating.id) || updating} onSave={save} onClose={() => setUpdating(null)} onReload={async (id) => (await refresh(true)).tasks.find((task) => task.id === id)} />}
    {details && (() => { const task = data?.tasks.find((item) => item.id === details.id) || details; return <TaskDetails task={task} onRestore={admin && task.archivedAt ? async () => { await setArchived(task, false); setDetails(null); } : undefined} onClose={() => setDetails(null)} />; })()}
    {deleting && <DeleteTask task={deleting} onDelete={remove} onClose={() => setDeleting(null)} />}
    {settings && data && <Settings initialTab={settings} user={user} data={data} onRefresh={() => refresh(true)} onClose={() => setSettings('')} onToast={setToast} />}
    {toast && <div className="toast" role="status">{toast}<button aria-label="Dismiss notification" onClick={() => setToast('')}><X size={16} /></button></div>}
  </>;
}

function TaskRow({ task, admin, canUpdate, today, pending, onStatus, onOpen, onArchive, onDelete }) {
  const archived = Boolean(task.archivedAt);
  const editable = canUpdate && !archived;
  const open = !archived && task.status !== 'Done';
  const overdue = open && task.due && task.due < today;
  const dueSoon = open && task.due && task.due >= today && (Date.parse(task.due) - Date.parse(today)) / 86400000 <= 3;
  return <article className={`task-row ${task.status === 'Done' ? 'is-done' : ''} ${admin ? 'with-archive' : ''}`}><div className="task-copy"><button className="task-title" onClick={onOpen}>{task.title}</button><div className="task-meta"><span className={`dept-badge ${deptClass(task.department)}`}>{task.department}</span><span className={`priority ${task.priority.toLowerCase()}`}>{task.priority === 'High' && <span>↑</span>}{task.priority} priority</span>{task.notes && <span className="notes-preview" title={task.notes}>{task.notes}</span>}</div></div><div className="task-owner" title={task.owner ? `Assigned to ${task.owner}${task.assignedBy ? ` by ${task.assignedBy}` : ''}` : 'Not assigned yet'}><span className="owner-avatar">{task.owner ? initials(task.owner) : '–'}</span><span>{task.owner || 'Unassigned'}</span></div><div className={`task-due ${overdue ? 'overdue' : dueSoon ? 'soon' : ''}`}><span>{task.due ? formatDate(task.due) : 'No due date'}</span>{archived ? <small>Archived {formatDateTime(task.archivedAt)}</small> : overdue ? <small>Overdue</small> : dueSoon ? <small>{task.due === today ? 'Due today' : 'Due soon'}</small> : task.assigned ? <small>Assigned {formatDate(task.assigned)}</small> : <small>Due date</small>}</div>{editable ? <select className={`status-select ${statusClass(task.status)}`} value={task.status} aria-label={`Status for ${task.title}`} disabled={pending} onChange={(event) => onStatus(event.target.value)}>{STATUSES.map((status) => <option key={status}>{status}</option>)}</select> : <span className={`status-label ${statusClass(task.status)}`}>{task.status}</span>}<div className="task-actions"><button className="icon-button" onClick={onOpen} aria-label={`${archived ? 'View' : admin ? 'Edit' : canUpdate ? 'Update' : 'View'} ${task.title}`} title={archived ? 'View details' : admin ? 'Edit task' : canUpdate ? 'Update task' : 'View details'}>{editable ? <Pencil size={15} /> : <Eye size={16} />}</button>{admin && <button className="icon-button" onClick={onArchive} disabled={pending} aria-label={`${archived ? 'Restore' : 'Archive'} ${task.title}`} title={archived ? 'Restore to active tasks' : 'Archive task'}>{archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}</button>}{admin && <button className="icon-button delete-action" onClick={onDelete} aria-label={`Delete ${task.title}`} title="Delete task"><Trash2 size={15} /></button>}</div></article>;
}
