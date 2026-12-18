import { useEffect, useState } from 'react';
import { Crown, FolderKanban } from 'lucide-react';
import { api, setCsrfToken } from '../api.js';
import { Brand } from './Auth.jsx';
import Modal from './Modal.jsx';

const COMPANIES = [['fabriq', 'fabrIQ'], ['mtv', 'MEIL Tech Ventures']];

// Asked once after signing up (and open later from "My profile"): who you are, who you report to, and the
// projects you work on and lead. The Super Admin sees all of it.
export default function Profile({ user, onSaved, onCancel, onLogout }) {
  const first = user.profileDone === false;
  const [data, setData] = useState(null);
  const [working, setWorking] = useState(new Set());
  const [leading, setLeading] = useState(new Set());
  // The lead role per project: Owner, Manager, Technical Lead or one a Super Admin added.
  const [roles, setRoles] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    api('/profile').then((result) => { if (!alive) return; setData(result); setWorking(new Set(result.working)); setLeading(new Set(result.leading)); setRoles(result.leadRoles || {}); }).catch((error) => { if (alive) setError(error.message); });
    return () => { alive = false; };
  }, []);
  const leadOptions = data?.roles?.length ? data.roles : [{ id: 'owner', name: 'Owner' }];
  // "—" means you don't lead it; picking a role makes you one of its leads.
  const chooseRole = (id, role) => { toggle(leading, setLeading, id, Boolean(role)); if (role) setRoles({ ...roles, [id]: role }); };
  const toggle = (set, setter, id, on) => { const next = new Set(set); if (on) next.add(id); else next.delete(id); setter(next); };
  async function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true); setError('');
    try {
      const result = await api('/profile', { method: 'PUT', body: {
        name: fields.get('name').trim(), company: fields.get('company') || user.company || 'fabriq',
        managerEmail: (fields.get('managerEmail') || '').trim(), working: [...working], leading: [...leading], leadRoles: Object.fromEntries([...leading].map((id) => [id, roles[id] || leadOptions[0].id])),
      } });
      setCsrfToken(result.csrfToken); onSaved(result.user);
    } catch (error) { setError(error.message); setBusy(false); }
  }
  const form = !data ? (error ? <p className="form-error" role="alert">{error}</p> : <p className="muted">Loading your profile…</p>) : <form onSubmit={submit} className="form-stack profile-form">
    <div className="profile-grid">
      <label>Full name<input name="name" defaultValue={data.profile.name} autoComplete="name" maxLength={80} required autoFocus /></label>
      <label>Work email<input value={data.profile.email} readOnly aria-readonly="true" /></label>
      {<label>Company<select name="company" defaultValue={data.profile.company}>{COMPANIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}
    </div>
    {<>
    {first || !data.profile.managerEmail
      ? <label>Your manager’s email<input name="managerEmail" type="email" defaultValue={data.profile.managerEmail} placeholder="The person you report to" maxLength={254} /><small>They’ll see your tasks and progress. It links up even if they haven’t joined yet.</small></label>
      : <label>Your manager’s email<input name="managerEmail" type="email" value={data.profile.managerEmail} readOnly aria-readonly="true" /><small>Set when you joined. It can’t be changed here.</small></label>}
    <fieldset className="profile-projects"><legend>Your projects</legend>
      {data.projects.length ? <table><thead><tr><th>Project</th><th><FolderKanban size={13} /> I work on it</th><th><Crown size={13} /> I lead it as</th></tr></thead><tbody>{data.projects.map((project) => <tr key={project.id}>
        <td>{project.name}</td>
        <td><input type="checkbox" aria-label={`I work on ${project.name}`} checked={working.has(project.id) || leading.has(project.id)} disabled={leading.has(project.id)} onChange={(event) => toggle(working, setWorking, project.id, event.target.checked)} /></td>
        <td><select aria-label={`My lead role in ${project.name}`} value={leading.has(project.id) ? roles[project.id] || leadOptions[0].id : ''} onChange={(event) => chooseRole(project.id, event.target.value)}><option value="">—</option>{leadOptions.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select></td>
      </tr>)}</tbody></table> : <p className="muted">No projects yet. An Admin adds them; you can choose yours later from My Details.</p>}
    </fieldset>
    </>}
    {error && <div className="form-error" role="alert">{error}</div>}
    <div className="form-actions"><button className="button" type="button" onClick={first ? onLogout : onCancel} disabled={busy}>{first ? 'Sign out' : 'Cancel'}</button><button className="button primary" disabled={busy}>{busy ? 'Saving…' : first ? 'Save and continue' : 'Save profile'}</button></div>
  </form>;
  return first
    ? <main className="password-page"><Brand large company={user.role === 'admin' ? 'joint' : user.company} /><section className="password-card profile-card"><span className="eyebrow">Welcome</span><h1>Tell us about you.</h1><p>This takes a minute. Then you can add the tasks you’re working on.</p>{form}</section></main>
    : <Modal wide title="My profile" subtitle="Your details, your manager and your projects." onClose={onCancel} busy={busy}>{form}</Modal>;
}
