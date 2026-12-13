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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    api('/profile').then((result) => { if (!alive) return; setData(result); setWorking(new Set(result.working)); setLeading(new Set(result.leading)); }).catch((error) => { if (alive) setError(error.message); });
    return () => { alive = false; };
  }, []);
  const toggle = (set, setter, id, on) => { const next = new Set(set); if (on) next.add(id); else next.delete(id); setter(next); };
  async function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true); setError('');
    try {
      const result = await api('/profile', { method: 'PUT', body: {
        name: fields.get('name').trim(), phone: fields.get('phone').trim(), company: fields.get('company'),
        managerEmail: (fields.get('managerEmail') || '').trim(), working: [...working], leading: [...leading],
      } });
      setCsrfToken(result.csrfToken); onSaved(result.user);
    } catch (error) { setError(error.message); setBusy(false); }
  }
  const form = !data ? (error ? <p className="form-error" role="alert">{error}</p> : <p className="muted">Loading your profile…</p>) : <form onSubmit={submit} className="form-stack profile-form">
    <div className="profile-grid">
      <label>Full name<input name="name" defaultValue={data.profile.name} autoComplete="name" maxLength={80} required autoFocus /></label>
      <label>Work email<input value={data.profile.email} readOnly aria-readonly="true" /></label>
      <label>Phone number<input name="phone" type="tel" defaultValue={data.profile.phone} autoComplete="tel" placeholder="+91 98765 43210" maxLength={20} required /></label>
      <label>Company<select name="company" defaultValue={data.profile.company}>{COMPANIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    </div>
    {user.role !== 'admin' && <>
    <label>Your manager’s email<input name="managerEmail" type="email" defaultValue={data.profile.managerEmail} placeholder="The person you report to" maxLength={254} /><small>They’ll see your tasks and progress. It links up even if they haven’t joined yet.</small></label>
    <fieldset className="profile-projects"><legend>Your projects</legend>
      {data.projects.length ? <table><thead><tr><th>Project</th><th><FolderKanban size={13} /> I work on it</th><th><Crown size={13} /> I lead it</th></tr></thead><tbody>{data.projects.map((project) => <tr key={project.id}>
        <td>{project.name}</td>
        <td><input type="checkbox" aria-label={`I work on ${project.name}`} checked={working.has(project.id) || leading.has(project.id)} disabled={leading.has(project.id)} onChange={(event) => toggle(working, setWorking, project.id, event.target.checked)} /></td>
        <td><input type="checkbox" aria-label={`I lead ${project.name}`} checked={leading.has(project.id)} onChange={(event) => toggle(leading, setLeading, project.id, event.target.checked)} /></td>
      </tr>)}</tbody></table> : <p className="muted">No projects yet. The Super Admin adds them; you can pick yours later from My profile.</p>}
    </fieldset>
    </>}
    {error && <div className="form-error" role="alert">{error}</div>}
    <div className="form-actions"><button className="button" type="button" onClick={first ? onLogout : onCancel} disabled={busy}>{first ? 'Sign out' : 'Cancel'}</button><button className="button primary" disabled={busy}>{busy ? 'Saving…' : first ? 'Save and continue' : 'Save profile'}</button></div>
  </form>;
  return first
    ? <main className="password-page"><Brand large company={user.company} /><section className="password-card profile-card"><span className="eyebrow">Welcome</span><h1>Tell us about you.</h1><p>This takes a minute. Then you can add the tasks you’re working on.</p>{form}</section></main>
    : <Modal wide title="My profile" subtitle="Your details, your manager and your projects." onClose={onCancel} busy={busy}>{form}</Modal>;
}
