import { useEffect, useState } from 'react';
import { Plus, X, UsersRound, Activity, SlidersHorizontal, Copy, KeyRound, ShieldCheck, Trash2, UserRoundCog } from 'lucide-react';
import Modal from './Modal.jsx';
import { api } from '../api.js';
import { ROLE_LABELS, statusLabel } from '../../shared/constants.js';

function temporaryPassword() {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return `${btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_')}#7a`; // always has a letter, number and symbol
}

export default function Settings({ initialTab, user, data, onRefresh, onClose, onToast }) {
  const [tab, setTab] = useState(initialTab);
  const [busy, setBusy] = useState(false);
  // Everyone else only has their own activity here; workspace settings are the Super Admin's.
  if (user.role === 'display') return <Modal wide title="Activity Log" subtitle="Task and project changes across fabrIQ and MEIL Tech Ventures." onClose={onClose}><ActivityLog workspace /></Modal>;
  // Admins: change people's access and read the whole log. Deleting, disabling and passwords stay with Super Admins.
  if (user.role === 'coordinator') return <Modal wide title="Workspace settings" subtitle="Change people’s access and see every change." onClose={onClose} busy={busy}><nav className="settings-tabs" aria-label="Workspace settings">{[['users', 'Access', UsersRound], ['activity', 'Activity log', Activity]].map(([key, label, Icon]) => <button key={key} aria-pressed={tab === key || (key === 'users' && tab === 'catalog')} className={tab === key || (key === 'users' && tab === 'catalog') ? 'selected' : ''} onClick={() => setTab(key)} disabled={busy}><Icon size={15} />{label}</button>)}</nav>
    {tab === 'activity' ? <ActivityLog /> : <UserAccess limited currentUser={user} owners={data.owners} onRefresh={onRefresh} busy={busy} setBusy={setBusy} onToast={onToast} />}
  </Modal>;
  if (user.role !== 'admin') return <Modal wide title="Activity Log" subtitle="Changes to your tasks, your projects and your account." onClose={onClose}><ActivityLog own /></Modal>;
  return <Modal wide title="Workspace settings" subtitle="Manage the people and details behind the work." onClose={onClose} busy={busy}><nav className="settings-tabs" aria-label="Workspace settings">{[['catalog', 'Departments & people', SlidersHorizontal], ['users', 'Access', UsersRound], ['activity', 'Activity log', Activity]].map(([key, label, Icon]) => <button key={key} aria-pressed={tab === key} className={tab === key ? 'selected' : ''} onClick={() => setTab(key)} disabled={busy}><Icon size={15} />{label}</button>)}</nav>
    {tab === 'catalog' && <Catalog data={data} onRefresh={onRefresh} busy={busy} setBusy={setBusy} onToast={onToast} />}
    {tab === 'users' && <UserAccess currentUser={user} owners={data.owners} onRefresh={onRefresh} busy={busy} setBusy={setBusy} onToast={onToast} />}
    {tab === 'activity' && <ActivityLog />}
  </Modal>;
}

function Catalog({ data, onRefresh, busy, setBusy, onToast }) {
  const [error, setError] = useState('');
  async function add(event, kind) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = new FormData(form).get('name').trim();
    setBusy(true); setError('');
    try { await api(`/${kind}`, { method: 'POST', body: { name } }); form.reset(); await onRefresh(); onToast('Added to the workspace.'); }
    catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  async function remove(kind, item) {
    setBusy(true); setError('');
    try { await api(`/${kind}/${item.id}`, { method: 'DELETE', body: {} }); await onRefresh(); onToast(`${item.name} removed.`); }
    catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  return <>{error && <div className="form-error" role="alert">{error}</div>}<div className="catalog-grid">{[['departments', 'Departments', 'departmentId', 'e.g. Finance'], ['owners', 'People', 'ownerId', 'e.g. Ravi']].map(([kind, title, field, placeholder]) => <section key={kind}><h3>{title}</h3><p className="muted">{kind === 'departments' ? 'Organise tasks by team.' : 'Names you can assign tasks to. To let someone sign in and update their own tasks, give them Assignee access under Access.'}</p><div className="catalog-pills">{data[kind].map((item) => { const count = data.tasks.filter((task) => task[field] === item.id).length; return <span className="catalog-pill" key={item.id}>{item.name}<small>{count}</small><button aria-label={`Remove ${item.name}`} title={count ? 'Reassign its tasks before removing' : `Remove ${item.name}`} onClick={() => remove(kind, item)} disabled={busy || count > 0}><X size={13} /></button></span>; })}</div><form className="inline-form" onSubmit={(event) => add(event, kind)}><input name="name" aria-label={`New ${kind === 'departments' ? 'department' : 'person'}`} placeholder={placeholder} required maxLength={80} /><button className="button primary small" disabled={busy}><Plus size={15} />Add</button></form></section>)}</div><p className="settings-note">An item used by a task stays available until you reassign those tasks.</p></>;
}

const roleOptions = [['assignee', 'Member'], ['coordinator', 'Admin'], ['admin', 'Super Admin'], ['display', 'Office Display (view only)'], ['viewer', 'Viewer']];

function UserAccess({ currentUser, owners, onRefresh, busy, setBusy, onToast, limited = false }) {
  const [users, setUsers] = useState(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [role, setRole] = useState('viewer');
  const [password, setPassword] = useState(temporaryPassword);
  const [credentials, setCredentials] = useState(null);
  const [resetting, setResetting] = useState(null);
  const [managing, setManaging] = useState(null);
  // Deleting a login: type its email to confirm, and choose who takes over its tasks and projects.
  const [deleting, setDeleting] = useState(null);
  async function remove(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setError('');
    try {
      await api(`/users/${deleting.id}`, { method: 'DELETE', body: { confirmEmail: form.get('confirmEmail').trim(), moveTo: form.get('moveTo') || '' } });
      const email = deleting.email; setDeleting(null); await Promise.all([load(), onRefresh()]); onToast(`Deleted ${email}.`);
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  async function load() { const result = await api('/users'); setUsers(result.users); }
  useEffect(() => { load().catch((error) => setError(error.message)); }, []);
  async function create(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const fields = { name: form.get('name').trim(), email: form.get('email').trim(), role, password, ...(form.get('ownerId') ? { ownerId: form.get('ownerId') } : {}) };
    setBusy(true); setError('');
    try { await api('/users', { method: 'POST', body: fields }); setCredentials({ email: fields.email, password }); setCreating(false); setRole('viewer'); setPassword(temporaryPassword()); await Promise.all([load(), onRefresh()]); onToast('Account created. Share the temporary login privately.'); }
    catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  async function update(user, fields) {
    setBusy(true); setError('');
    try { await api(`/users/${user.id}`, { method: 'PATCH', body: fields }); await Promise.all([load(), onRefresh()]); onToast('Account updated.'); }
    catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  // Resetting opens its own window, so the temporary password shows right there (not at the top of a long list),
  // and it doesn't rely on the browser's confirm popup, which some browsers block.
  function reset(user) { setError(''); setResetting(user); }
  async function copy() {
    try { await navigator.clipboard.writeText(`fabrIQ Setup Tracker\n${window.location.origin}\nEmail: ${credentials.email}\nTemporary password: ${credentials.password}\nChange your password on first sign-in.`); onToast('Login details copied.'); }
    catch { onToast('Select and copy the login details shown here.'); }
  }
  return <div className="access-panel"><div className="settings-section-heading"><div><h3>Who Has Access</h3><p className="muted">{limited ? 'You can change anyone’s access between Member, Admin, Viewer and Office Display. Super Admins handle Super Admin access, disabling or deleting logins and passwords. Password resets go by email.' : 'Super Admins have full control and are the only ones who delete, disable logins or reset passwords. Admins run everything else, including changing people’s access. Members give, share and update tasks; Project Owners run their projects’ tasks. Viewers can only read.'}</p></div>{!limited && <button className="button primary small" onClick={() => { setCreating(!creating); setCredentials(null); }} disabled={busy}><Plus size={15} />Add person</button>}</div>
    {error && <div className="form-error" role="alert">{error}<button className="button small" onClick={() => load().then(() => setError('')).catch((error) => setError(error.message))}>Retry</button></div>}
    {credentials && <div className="credentials-box"><div><ShieldCheck size={17} /><strong>Temporary login</strong><button className="icon-button" aria-label="Dismiss login details" onClick={() => setCredentials(null)}><X size={15} /></button></div><dl><dt>Email</dt><dd>{credentials.email}</dd><dt>Password</dt><dd className="secret-value">{credentials.password}</dd></dl><p>Share these privately. The user must change their password on first sign-in.</p><button className="button small" onClick={copy}><Copy size={14} />Copy login details</button></div>}
    {creating && <form className="create-user-form" onSubmit={create}><div className="task-form"><label>Name<input name="name" required maxLength={80} autoFocus placeholder="e.g. Shashi" /></label><label>Email<input name="email" type="email" required maxLength={254} placeholder="shashi@example.com" /></label><label>Access<select name="role" aria-label="Access" value={role} onChange={(event) => setRole(event.target.value)}><option value="viewer">Viewer — read and export</option><option value="assignee">Assignee — update own tasks</option><option value="admin">HR admin — manage workspace</option></select></label>{role === 'assignee' ? <><label>Tasks assigned to<select name="ownerId" aria-label="Tasks assigned to" defaultValue=""><option value="">Match this person’s name</option>{owners.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><p className="assignee-hint">They will see only tasks assigned to this name. If their name isn’t under People yet, it is added.</p></>
      : <><label>This is<select name="ownerId" aria-label="This is" defaultValue=""><option value="">Not linked to a person</option>{owners.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><p className="assignee-hint">Link the account to their name under People so they have their own tasks and can lead projects.</p></>}<label>Temporary password<input name="password" aria-label="Temporary password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={12} maxLength={128} autoComplete="off" /><small>Must be at least 12 characters.</small></label><div className="form-actions full"><button className="button small" type="button" onClick={() => { setCreating(false); setRole('viewer'); }} disabled={busy}>Cancel</button><button className="button primary small" disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button></div></div></form>}
    {deleting && <form className="delete-login-box" onSubmit={remove} aria-label={`Delete ${deleting.email}`}>
      <div><Trash2 size={17} /><strong>Delete {deleting.email} for good?</strong><button type="button" className="icon-button" aria-label="Cancel deleting" onClick={() => setDeleting(null)}><X size={15} /></button></div>
      <p>The login and its person are removed from the tracker and can’t be brought back. The Activity Log keeps the history.</p>
      {deleting.ownerId && <label>Move their tasks and projects to<select name="moveTo" aria-label="Move their tasks and projects to" defaultValue=""><option value="">No one (only if they have none)</option>{owners.filter((item) => item.id !== deleting.ownerId).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
      <label>Type the email to confirm<input name="confirmEmail" aria-label="Type the email to confirm" autoComplete="off" placeholder={deleting.email} required /></label>
      <div className="form-actions"><button className="button small" type="button" onClick={() => setDeleting(null)} disabled={busy}>Cancel</button><button className="button small danger" disabled={busy}>{busy ? 'Deleting…' : 'Delete Login'}</button></div>
    </form>}
    {!users ? <p className="muted">Loading accounts…</p> : <div className="user-list">{users.map((user) => <div className={`user-row ${user.active ? '' : 'disabled-user'}`} key={user.id}><div className="user-info"><strong>{user.name}{user.id === currentUser.id && <small> You</small>}</strong><span>{user.email}</span>{!user.active && <span className="disabled-tag">Disabled</span>}</div><span className={`company-tag ${user.company}`} title="Chosen by the person when they sign in">{user.company === 'mtv' ? 'MTV' : 'fabrIQ'}</span><select aria-label={`Access for ${user.name}`} value={user.role} disabled={busy || user.id === currentUser.id || (limited && user.role === 'admin')} title={limited && user.role === 'admin' ? 'Only Super Admins change Super Admin access' : undefined} onChange={(event) => update(user, { role: event.target.value })}>{roleOptions.map(([value, label]) => <option key={value} value={value} disabled={limited && value === 'admin' && user.role !== 'admin'}>{label}</option>)}</select>{limited ? null : user.role === 'assignee' ? <select className="owner-link" aria-label={`Tasks assigned to for ${user.name}`} title="Sees and updates tasks assigned to this name" value={user.ownerId} disabled={busy} onChange={(event) => update(user, { ownerId: event.target.value })}>{owners.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
        : <select className="owner-link" aria-label={`Person for ${user.name}`} title="Their own tasks, and the projects they can lead" value={user.ownerId} disabled={busy} onChange={(event) => update(user, { ownerId: event.target.value })}><option value="">Not linked</option>{owners.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>}{!limited && <>{user.role !== 'display' && <button className="icon-button" aria-label={`Change manager for ${user.name}`} data-tip={user.managerEmail ? `Manager: ${user.managerEmail}` : 'Set their manager'} onClick={() => { setError(''); setManaging(user); }} disabled={busy}><UserRoundCog size={16} /></button>}<button className="icon-button" aria-label={`Reset password for ${user.name}`} title="Reset password" onClick={() => reset(user)} disabled={busy || user.id === currentUser.id}><KeyRound size={16} /></button><button className="button small" onClick={() => update(user, { active: !user.active })} disabled={busy || user.id === currentUser.id}>{user.active ? 'Disable' : 'Enable'}</button><button className="icon-button danger-icon" aria-label={`Delete login ${user.email}`} title="Delete login" onClick={() => { setDeleting(user); setCredentials(null); }} disabled={busy || user.id === currentUser.id}><Trash2 size={16} /></button></>}</div>)}</div>}
    {managing && <ManagerEmail user={managing} onClose={() => setManaging(null)} onSaved={async () => { setManaging(null); await Promise.all([load(), onRefresh()]); onToast('Manager updated.'); }} />}
    {resetting && <ResetPassword user={resetting} onDone={() => load().catch(() => {})} onToast={onToast} onClose={() => setResetting(null)} />}<p className="settings-note">New accounts start with a temporary password. Changing access, an assignee’s linked name or disabling an account signs out its existing sessions.</p>
  </div>;
}

function ActivityLog({ own = false, workspace = false }) {
  const [entries, setEntries] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  async function load(before) {
    setLoading(true); setError('');
    try { const result = await api(`/audit${before ? `?before=${before}` : ''}`); setEntries((previous) => before ? [...previous, ...result.entries] : result.entries); setHasMore(result.hasMore); }
    catch (error) { setError(error.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);
  return <div className="activity-panel"><h3>A record of the work</h3><p className="muted">{workspace ? 'Every task and project change, newest first.' : own ? 'Every change to tasks you work on, asked for or own, your projects and your account, newest first.' : 'Task changes, account updates and password resets are recorded here.'}</p>{error && <div className="form-error" role="alert">{error}<button className="button small" onClick={() => load()}>Retry</button></div>}<div className="activity-list">{entries.map((entry) => <details key={entry.id} className="activity-entry"><summary><span className="activity-dot" /><span><strong>{entry.actor}</strong> {entry.action} <strong>{entry.entityName}</strong><small>{entry.entityType} · {new Date(entry.createdAt).toLocaleString('en-IN')}</small></span></summary><AuditDetails entry={entry} /></details>)}</div>{loading && <p className="muted">Loading activity…</p>}{!loading && !error && !entries.length && <p className="muted">No activity yet.</p>}{hasMore && <button className="button small" onClick={() => load(entries.at(-1)?.id)} disabled={loading}>Load older activity</button>}</div>;
}

function AuditDetails({ entry }) {
  // Internal ids and bookkeeping stay out; the rest reads in plain words.
  const ignored = new Set(['id', 'version', 'order', 'departmentId', 'ownerId', 'archivedAt', 'createdAt', 'updatedAt', 'updatedBy', 'assignedById', 'projectId', 'respondedAt', 'parkedBy', 'dueChanges', 'phone', 'mustChangePassword', 'leads', 'members']);
  const labels = { title: 'Task', owner: 'Assigned to', assignedBy: 'Assigned by', assigned: 'Assigned date', due: 'Due date', dueTime: 'Due time', notes: 'Notes', archivedBy: 'Archived by', role: 'Access', status: 'Status', priority: 'Priority', department: 'Department', workstream: 'Project', acceptance: 'Request', declineReason: 'Reason declined', parkedAt: 'Parked', partners: 'Shared with', name: 'Name', email: 'Email', company: 'Company', active: 'Active', managerEmail: 'Manager’s email', profileDone: 'Details filled in' };
  const shown = (key, value) => key === 'status' && value ? statusLabel(value) : key === 'role' && value ? ROLE_LABELS[value] || value : key === 'company' && value ? (value === 'mtv' ? 'MEIL Tech Ventures' : 'fabrIQ') : key === 'acceptance' && value ? ({ accepted: 'Accepted', pending: 'Waiting for a reply', declined: 'Declined' }[value] || value) : key === 'partners' && Array.isArray(value) ? value.map((item) => item.name || item).join(', ') : key === 'parkedAt' ? Boolean(value) : value;
  const keys = [...new Set([...Object.keys(entry.before || {}), ...Object.keys(entry.after || {})])].filter((key) => !ignored.has(key) && JSON.stringify(entry.before?.[key]) !== JSON.stringify(entry.after?.[key]));
  if (!keys.length) return <p className="audit-detail">This action does not expose password or session data.</p>;
  const text = (value) => value === undefined || value === null || value === '' ? '—' : typeof value === 'boolean' ? value ? 'Yes' : 'No' : String(value);
  return <div className="audit-detail"><table><thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead><tbody>{keys.map((key) => <tr key={key}><td>{labels[key] || key}</td><td>{text(shown(key, entry.before?.[key]))}</td><td>{text(shown(key, entry.after?.[key]))}</td></tr>)}</tbody></table></div>;
}

// The Super Admin creates a temporary password for someone who can't sign in. Works without email: share it
// privately, and they choose their own password straight after signing in with it.
// The Super Admin fixes someone's manager. People can't change it themselves once it's set.
function ManagerEmail({ user, onClose, onSaved }) {
  const [value, setValue] = useState(user.managerEmail || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(event) {
    event.preventDefault();
    setBusy(true); setError('');
    try { await api(`/users/${user.id}/manager`, { method: 'PUT', body: { managerEmail: value.trim() } }); await onSaved(); }
    catch (failure) { setError(failure.message); setBusy(false); }
  }
  return <Modal title="Change manager" subtitle={`${user.name} · ${user.email}`} onClose={onClose} busy={busy}>
    <form className="task-form" onSubmit={save}>
      <label className="full">Manager’s email<input type="email" aria-label="Manager’s email" value={value} onChange={(event) => setValue(event.target.value)} placeholder="The person they report to" maxLength={254} autoFocus /><small>Their manager sees their tasks and progress. Leave it empty for no manager.</small></label>
      {error && <p className="form-error full" role="alert">{error}</p>}
      <div className="form-actions full"><button className="button" type="button" onClick={onClose} disabled={busy}>Cancel</button><button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save manager'}</button></div>
    </form>
  </Modal>;
}

function ResetPassword({ user, onDone, onToast, onClose }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function create() {
    setBusy(true); setError('');
    const next = temporaryPassword();
    try { await api(`/users/${user.id}/password`, { method: 'POST', body: { password: next } }); setPassword(next); onToast('Temporary password created.'); onDone(); }
    catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  const details = `fabrIQ & MTV Task Tracker\n${window.location.origin}\nEmail: ${user.email}\nTemporary password: ${password}\nYou'll choose your own password when you sign in.`;
  async function copy() {
    try { await navigator.clipboard.writeText(details); onToast('Login details copied.'); }
    catch { onToast('Select and copy the login details shown here.'); }
  }
  return <Modal title={password ? 'Temporary password ready' : 'Reset password'} subtitle={`${user.name} · ${user.email}`} onClose={onClose} busy={busy}>
    {password ? <div className="credentials-box in-modal">
      <dl><dt>Email</dt><dd>{user.email}</dd><dt>Temporary password</dt><dd className="secret-value" aria-label="Temporary password">{password}</dd></dl>
      <p>Share these privately (in person or a direct message). {user.name.split(' ')[0]} signs in with them and is asked to choose their own password straight away. This password is shown only once.</p>
      <div className="form-actions"><button className="button" onClick={copy}><Copy size={14} />Copy login details</button><button className="button primary" onClick={onClose}>Done</button></div>
    </div> : <>
      <p>This creates a new temporary password for {user.name} and signs them out everywhere. Their old password stops working.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="form-actions"><button className="button" onClick={onClose} disabled={busy}>Cancel</button><button className="button primary" onClick={create} disabled={busy}><KeyRound size={15} />{busy ? 'Creating…' : 'Create temporary password'}</button></div>
    </>}
  </Modal>;
}
