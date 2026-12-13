import { useState } from 'react';
import { Crown, Plus, X } from 'lucide-react';
import Modal from './Modal.jsx';

// Every project, who leads it and who works on it. The Super Admin enters the company's projects and can
// remove any lead; people choose the projects they lead here or on their profile, and step down.
export default function Projects({ projects, user, admin, onCreate, onLead, onRemoveLead, onClose, page = false }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const linked = Boolean(user.ownerId);
  const mine = (project) => project.leads.some((lead) => lead.ownerId === user.ownerId);
  const sorted = [...projects].sort((a, b) => Number(mine(b)) - Number(mine(a)) || a.name.localeCompare(b.name));

  async function run(key, action) {
    setBusy(key); setError('');
    try { await action(); return true; }
    catch (error) { setError(error.message); return false; }
    finally { setBusy(''); }
  }
  async function create(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = new FormData(form).get('name').trim();
    if (await run('new', () => onCreate(name))) form.reset();
  }

  const subtitle = admin ? 'Add the company’s projects here. People pick the ones they work on and lead from their profile.' : 'Choose the projects you lead. Leads add, edit, assign and archive that project’s tasks.';
  const body = <>
    {!linked && !admin && <p className="project-note">{admin ? 'Your account isn’t linked to a person, so you can’t lead projects yourself. You can still add projects and remove leads.' : 'Finish your profile to choose the projects you lead.'}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <ul className="project-list">{sorted.map((project) => {
      const leading = mine(project);
      return <li key={project.id} className={`project-item ${leading ? 'leading' : ''}`}>
        <div className="project-copy">
          <strong>{project.name}</strong>
          <span className="muted">{project.taskCount} {project.taskCount === 1 ? 'task' : 'tasks'}{project.members?.length ? ` · ${project.members.length} working on it` : ''}</span>
          {page && project.members?.length > 0 && <div className="project-members">{project.members.map((member) => <span key={member.ownerId} className="member-chip" title={member.name}>{member.name.split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase()}</span>)}<span className="muted">{project.members.map((member) => member.name).join(', ')}</span></div>}
          <div className="project-leads">{project.leads.length ? project.leads.map((lead) => <span key={lead.ownerId} className={`lead-chip ${lead.ownerId === user.ownerId ? 'me' : ''}`}><Crown size={12} />{lead.ownerId === user.ownerId ? 'You' : lead.name}{admin && lead.ownerId !== user.ownerId && <button aria-label={`Remove ${lead.name} as lead of ${project.name}`} title="Remove as lead" disabled={Boolean(busy)} onClick={() => run(project.id, () => onRemoveLead(project, lead))}><X size={12} /></button>}</span>) : <span className="muted">No lead yet</span>}</div>
        </div>
        {linked && (leading
          ? <button className="button small" disabled={Boolean(busy)} onClick={() => run(project.id, () => onRemoveLead(project, { ownerId: user.ownerId, name: 'you' }))}>{busy === project.id ? 'Saving…' : 'Step down'}</button>
          : <button className="button small primary" disabled={Boolean(busy)} onClick={() => run(project.id, () => onLead(project))}><Crown size={14} />{busy === project.id ? 'Saving…' : 'I lead this'}</button>)}
      </li>;
    })}</ul>
    {!projects.length && <p className="muted">{admin ? 'No projects yet. Add the company’s projects below so people can pick theirs.' : 'No projects yet. The Super Admin adds them.'}</p>}
    {admin && <form className="inline-form project-new" onSubmit={create}>
      <input name="name" aria-label="New project name" placeholder="Add a company project, e.g. Arka solar platform" required maxLength={80} />
      <button className="button primary small" disabled={Boolean(busy)}><Plus size={15} />{busy === 'new' ? 'Adding…' : linked ? 'Add and lead' : 'Add project'}</button>
    </form>}
  </>;
  return page
    ? <section className="page-panel" aria-label="Projects"><div className="page-panel-head"><div><h1>Projects</h1><p>{subtitle}</p></div><span className="page-count">{projects.length} {projects.length === 1 ? 'project' : 'projects'}</span></div>{body}</section>
    : <Modal wide title="Projects" subtitle={subtitle} onClose={onClose} busy={Boolean(busy)}>{body}</Modal>;
}
