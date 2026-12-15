import { useEffect, useState } from 'react';
import { CircleAlert, Crown, FolderKanban, Hourglass, KeyRound, Mail, Search } from 'lucide-react';
import { api } from '../api.js';
import { ROLE_LABELS } from '../../shared/constants.js';

const COMPANY = { fabriq: 'fabrIQ', mtv: 'MTV' };
const initials = (name) => name.split(/\s+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join('').toUpperCase();

// The directory of everyone who has signed up: their contact details, who they report to, their projects and
// how their tasks are going. Everyone can see it; only Super Admins manage accounts (onManage).
export default function People({ onManage }) {
  const [people, setPeople] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [company, setCompany] = useState('');
  useEffect(() => {
    let alive = true;
    api('/people').then((result) => { if (alive) setPeople(result.people); }).catch((error) => { if (alive) setError(error.message); });
    return () => { alive = false; };
  }, []);
  const shown = (people || []).filter((person) => (!company || person.company === company)
    && (!query.trim() || [person.name, person.email, person.manager?.email, person.manager?.name, ...person.working].join(' ').toLowerCase().includes(query.trim().toLowerCase())));
  const pending = (people || []).filter((person) => person.role !== 'admin' && !person.profileDone).length;
  return <section className="page-panel" aria-label="People directory">
    <div className="page-panel-head"><div><h1>People Directory</h1><p>Everyone across fabrIQ and MEIL Tech Ventures: how to reach them, who they report to and their projects.</p></div>{onManage && <button className="button" onClick={onManage}><KeyRound size={15} />Access & Passwords</button>}</div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {!people ? !error && <p className="muted">Loading people…</p> : <>
      <div className="people-summary">
        <div><strong>{people.length}</strong><span>Team Members</span></div>
        <div><strong>{people.filter((p) => p.company === 'fabriq').length}</strong><span>fabrIQ</span></div>
        <div><strong>{people.filter((p) => p.company === 'mtv').length}</strong><span>MTV</span></div>
        <div className={pending ? 'warn' : ''}><strong>{pending}</strong><span>Profile Not Filled</span></div>
      </div>
      <div className="task-toolbar"><div className="search-field"><Search size={17} /><input type="search" placeholder="Search name, email, manager or project…" aria-label="Search people" value={query} onChange={(event) => setQuery(event.target.value)} /></div><select className="owner-filter" aria-label="Filter by company" value={company} onChange={(event) => setCompany(event.target.value)}><option value="">Both companies</option><option value="fabriq">fabrIQ</option><option value="mtv">MEIL Tech Ventures</option></select></div>
      <div className="people-grid">{shown.map((person) => {
        const percent = person.tasks.total ? Math.round(person.tasks.done / person.tasks.total * 100) : 0;
        return <article key={person.id} className={`person-card ${person.active ? '' : 'inactive'}`}>
          <header><span className={`person-avatar ${person.company}`}>{initials(person.name)}</span><div><h3>{person.name}</h3><span className="person-role">{ROLE_LABELS[person.role] || person.role} · {COMPANY[person.company]}{!person.active && ' · Disabled'}</span></div></header>
          <ul className="person-facts">
            <li><Mail size={14} /><span>{person.email}</span></li>
            <li><Crown size={14} /><span>{person.manager ? <>Reports to {person.manager.name || person.manager.email}{!person.manager.joined && <em> (not joined yet)</em>}</> : <em>No manager given</em>}</span></li>
            {person.reports > 0 && <li><Crown size={14} /><span>Manages {person.reports} {person.reports === 1 ? 'person' : 'people'}</span></li>}
            <li><FolderKanban size={14} /><span>{person.working.length ? person.working.map((name) => person.leading.includes(name) ? `${name} (owner)` : name).join(', ') : <em>No projects picked</em>}</span></li>
          </ul>
          {person.role !== 'admin' && !person.profileDone ? <p className="person-pending"><CircleAlert size={14} />Hasn’t filled their profile yet</p>
            : <div className="pcard-progress"><div><span>{person.tasks.done} of {person.tasks.total} Tasks Completed</span>{person.tasks.overdue > 0 && <span className="overdue">{person.tasks.overdue} overdue</span>}</div><div className="progress-track"><span style={{ width: `${percent}%` }} /></div>
              <div className="person-aging"><Hourglass size={13} /><span>Task Ageing</span><strong>{person.tasks.averageAge}d avg</strong><strong className={person.tasks.oldestAge > 14 ? 'stale' : person.tasks.oldestAge > 7 ? 'old' : ''}>{person.tasks.oldestAge}d oldest</strong></div></div>}
        </article>;
      })}</div>
      {!shown.length && <p className="muted">No one matches.</p>}
    </>}
  </section>;
}
