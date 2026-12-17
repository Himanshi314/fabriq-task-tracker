import { useState } from 'react';
import { ArrowRightLeft, BadgeCheck, Building2, Crown, Plus, X } from 'lucide-react';
import Modal from './Modal.jsx';

// Every project, who owns it and who works on it. Admins and Super Admins add the company's projects (and
// departments); people choose the projects they own, remove themselves as owner, or transfer ownership.
// Super Admins can remove or transfer any owner.
export default function Projects({ projects, user, admin, owners = [], canAddProjects = admin, canAddDepartments = false, departments = [], onCreate, onLead, onRemoveLead, onTransfer, onAssign, onChangeRole, onAddDepartment, leadRoles = [], onAddLeadRole, onDeleteLeadRole, onClose, page = false }) {
  const roles = leadRoles.length ? leadRoles : [{ id: 'owner', name: 'Owner' }];
  const [leadAs, setLeadAs] = useState({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [transfer, setTransfer] = useState(null);
  const [assignTo, setAssignTo] = useState({});
  const [assignRole, setAssignRole] = useState({});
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
  async function createRole(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = new FormData(form).get('role').trim();
    if (await run('role', () => onAddLeadRole(name))) form.reset();
  }
  async function createDepartment(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = new FormData(form).get('department').trim();
    if (await run('department', () => onAddDepartment(name))) form.reset();
  }

  const subtitle = canAddProjects ? 'Add the company’s projects and assign who leads each one (Owner, Manager, or any role you add below). People can also choose theirs from their profile.' : 'Choose the projects you lead, and your role: Owner, Manager, Technical Lead. Project leads add, edit, assign and archive that project’s tasks.';
  const body = <>
    {!linked && !admin && <p className="project-note">Finish your profile to choose the projects you own.</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <ul className="project-list">{sorted.map((project) => {
      const owning = mine(project);
      return <li key={project.id} className={`project-item ${owning ? 'leading' : ''}`}>
        <div className="project-copy">
          <strong>{project.name}</strong>
          <span className="muted">{project.taskCount} {project.taskCount === 1 ? 'task' : 'tasks'}{project.members?.length ? ` · ${project.members.length} working on it` : ''}</span>
          {page && project.members?.length > 0 && <div className="project-members">{project.members.slice(0, 8).map((member) => <span key={member.ownerId} className="member-chip" title={member.name}>{member.name.split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase()}</span>)}{project.members.length > 8 && <span className="member-chip more" title={project.members.slice(8).map((member) => member.name).join(', ')}>+{project.members.length - 8}</span>}<span className="muted member-names" title={project.members.map((member) => member.name).join(', ')}>{project.members.map((member) => member.name).join(', ')}</span></div>}
          <div className="project-leads">{project.leads.length ? project.leads.map((lead) => <span key={lead.ownerId} className={`lead-chip ${lead.ownerId === user.ownerId ? 'me' : ''}`}><Crown size={12} />{lead.ownerId === user.ownerId ? 'You' : lead.name}{onChangeRole && (admin || lead.ownerId === user.ownerId) ? <select className="lead-role-select" aria-label={`${lead.ownerId === user.ownerId ? 'My' : `${lead.name}’s`} role in ${project.name}`} value={lead.roleId || 'owner'} disabled={Boolean(busy)} onChange={(event) => { const roleId = event.target.value; run(project.id, () => onChangeRole(project, lead, roleId)); }}>{roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select> : <em className="lead-role">{lead.role || 'Owner'}</em>}
            {admin && lead.ownerId !== user.ownerId && <>
              <button aria-label={`Transfer ownership of ${project.name} from ${lead.name}`} title="Transfer Ownership" disabled={Boolean(busy)} onClick={() => setTransfer({ project, from: lead })}><ArrowRightLeft size={12} /></button>
              <button aria-label={`Remove ${lead.name} as owner of ${project.name}`} title="Remove as Owner" disabled={Boolean(busy)} onClick={() => run(project.id, () => onRemoveLead(project, lead))}><X size={12} /></button>
            </>}</span>) : <span className="muted">No owner yet</span>}</div>
          {admin && onAssign && (() => { const free = owners.filter((person) => !project.leads.some((lead) => lead.ownerId === person.id)); return free.length > 0 && <form className="project-assign" onSubmit={(event) => { event.preventDefault(); const to = assignTo[project.id]; if (!to) return; const person = owners.find((item) => item.id === to); run(project.id, () => onAssign(project, person, assignRole[project.id] || roles[0].id)).then((ok) => ok && setAssignTo({ ...assignTo, [project.id]: '' })); }}>
            <select className="small" aria-label={`Person to assign to ${project.name}`} value={assignTo[project.id] || ''} onChange={(event) => setAssignTo({ ...assignTo, [project.id]: event.target.value })}><option value="">Assign someone…</option>{free.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select>
            <select className="small" aria-label={`Their role in ${project.name}`} value={assignRole[project.id] || roles[0].id} onChange={(event) => setAssignRole({ ...assignRole, [project.id]: event.target.value })}>{roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select>
            <button className="button small" disabled={Boolean(busy) || !assignTo[project.id]}><Plus size={14} />Assign</button>
          </form>; })()}
        </div>
        {linked && (owning
          ? <div className="project-actions">
            <button className="button small" disabled={Boolean(busy)} onClick={() => setTransfer({ project, from: { ownerId: user.ownerId, name: 'you' } })}><ArrowRightLeft size={14} />Transfer Ownership</button>
            <button className="button small" disabled={Boolean(busy)} onClick={() => run(project.id, () => onRemoveLead(project, { ownerId: user.ownerId, name: 'you' }))}>{busy === project.id ? 'Saving…' : 'Remove as Owner'}</button>
          </div>
          : <div className="project-actions lead-as">
            <select className="small" aria-label={`My lead role in ${project.name}`} value={leadAs[project.id] || roles[0].id} onChange={(event) => setLeadAs({ ...leadAs, [project.id]: event.target.value })}>{roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select>
            <button className="button small primary" disabled={Boolean(busy)} onClick={() => run(project.id, () => onLead(project, leadAs[project.id] || roles[0].id))}><Crown size={14} />{busy === project.id ? 'Saving…' : 'I Lead This'}</button>
          </div>)}
      </li>;
    })}</ul>
    {!projects.length && <p className="muted">{canAddProjects ? 'No projects yet. Add the company’s projects below so people can choose theirs.' : 'No projects yet. An Admin adds them.'}</p>}
    {canAddProjects && <form className="inline-form project-new" onSubmit={create}>
      <input name="name" aria-label="New project name" placeholder="Add a company project, e.g. Arka solar platform" required maxLength={80} />
      <button className="button primary small" disabled={Boolean(busy)}><Plus size={15} />{busy === 'new' ? 'Adding…' : 'Add Project'}</button>
    </form>}
    {page && canAddDepartments && <section className="department-admin" aria-label="Departments">
      <h2><Building2 size={17} />Departments</h2>
      <div className="department-chips">{departments.map((item) => <span key={item.id} className="member-chip wide">{item.name}</span>)}</div>
      <form className="inline-form project-new" onSubmit={createDepartment}>
        <input name="department" aria-label="New department name" placeholder="Add a department, e.g. Finance" required maxLength={80} />
        <button className="button primary small" disabled={Boolean(busy)}><Plus size={15} />{busy === 'department' ? 'Adding…' : 'Add Department'}</button>
      </form>
    </section>}
    {page && admin && onAddLeadRole && <section className="department-admin" aria-label="Lead Roles">
      <h2><BadgeCheck size={17} />Lead Roles</h2>
      <p className="muted">The roles people pick when they lead a project. Every role runs the project’s tasks the same way.</p>
      <div className="department-chips">{roles.map((role) => <span key={role.id} className="member-chip wide lead-role-chip">{role.name}{roles.length > 1 && <button aria-label={`Remove the ${role.name} role`} title="Remove role" disabled={Boolean(busy)} onClick={() => run(`role-${role.id}`, () => onDeleteLeadRole(role))}><X size={12} /></button>}</span>)}</div>
      <form className="inline-form project-new" onSubmit={createRole}>
        <input name="role" aria-label="New lead role" placeholder="Add a role, e.g. Sponsor" required maxLength={80} />
        <button className="button primary small" disabled={Boolean(busy)}><Plus size={15} />{busy === 'role' ? 'Adding…' : 'Add Role'}</button>
      </form>
    </section>}
    {transfer && <TransferOwnership project={transfer.project} from={transfer.from} owners={owners.filter((item) => item.id !== transfer.from.ownerId)} onClose={() => setTransfer(null)}
      onSave={async (to) => { if (await run(transfer.project.id, () => onTransfer(transfer.project, transfer.from, to))) setTransfer(null); }} busy={Boolean(busy)} />}
  </>;
  return page
    ? <section className="page-panel" aria-label="Projects"><div className="page-panel-head"><div><h1>Projects & Owners</h1><p>{subtitle}</p></div><span className="page-count">{projects.length} {projects.length === 1 ? 'Project' : 'Projects'}</span></div>{body}</section>
    : <Modal wide title="Projects & Owners" subtitle={subtitle} onClose={onClose} busy={Boolean(busy)}>{body}</Modal>;
}

// Hands a project to someone else: the current owner steps off and the chosen person becomes its owner.
function TransferOwnership({ project, from, owners, onSave, onClose, busy }) {
  const [to, setTo] = useState('');
  return <Modal title="Transfer Ownership" subtitle={`${project.name}: choose who takes over from ${from.name === 'you' ? 'you' : from.name}.`} onClose={onClose} busy={busy}>
    <form className="form-stack" onSubmit={(event) => { event.preventDefault(); const person = owners.find((item) => item.id === to); if (person) onSave(person); }}>
      <label>New owner<select aria-label="New owner" value={to} onChange={(event) => setTo(event.target.value)} required><option value="">Choose a person</option>{owners.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <div className="form-actions"><button className="button" type="button" onClick={onClose} disabled={busy}>Cancel</button><button className="button primary" disabled={busy || !to}>{busy ? 'Saving…' : 'Transfer Ownership'}</button></div>
    </form>
  </Modal>;
}
