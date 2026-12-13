import { useEffect, useState } from 'react';
import { CircleAlert, Crown, FolderKanban, Hourglass, KeyRound, Mail, Phone, Search } from 'lucide-react';
import { api } from '../api.js';

const COMPANY = { fabriq: 'fabrIQ', mtv: 'MTV' };
const ROLE = { admin: 'Super Admin', assignee: 'Employee', viewer: 'Viewer' };
const initials = (name) => name.split(/\s+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join('').toUpperCase();

// The Super Admin's directory of everyone who has signed up: their details, who they report to, their
// projects and how their tasks are going.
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
    && (!query.trim() || [person.name, person.email, person.phone, person.manager?.email, person.manager?.name, ...person.working].join(' ').toLowerCase().includes(query.trim().toLowerCase())));
  const pending = (people || []).filter((person) => person.role !== 'admin' && !person.profileDone).length;
  return <section className="page-panel" aria-label="People directory">
    <div className="page-panel-head"><div><h1>People</h1><p>Everyone who has signed up, who they report to, and their projects.</p></div><button className="button" onClick={onManage}><KeyRound size={15} />Access & passwords</button></div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {!people ? !error && <p className="muted">Loading people…</p> : <>
      <div className="people-summary">
        <div><strong>{people.length}</strong><span>accounts</span></div>
        <div><strong>{people.filter((p) => p.company === 'fabriq').length}</strong><span>fabrIQ</span></div>
        <div><strong>{people.filter((p) => p.company === 'mtv').length}</strong><span>MTV</span></div>
        <div className={pending ? 'warn' : ''}><strong>{pending}</strong><span>profile not filled</span></div>
      </div>
      <div className="task-toolbar"><div className="search-field"><Search size={17} /><input type="search" placeholder="Search name, email, manager or project…" aria-label="Search people" value={query} onChange={(event) => setQuery(event.target.value)} /></div><select className="owner-filter" aria-label="Filter by company" value={company} onChange={(event) => setCompany(event.target.value)}><option value="">Both companies</option><option value="fabriq">fabrIQ</option><option value="mtv">MEIL Tech Ventures</option></select></div>
      <div className="people-grid">{shown.map((person) => {
        const percent = person.tasks.total ? Math.round(person.tasks.done / person.tasks.total * 100) : 0;
        return <article key={person.id} className={`person-card ${person.active ? '' : 'inactive'}`}>
          <header><span className={`person-avatar ${person.company}`}>{initials(person.name)}</span><div><h3>{person.name}</h3><span className="person-role">{ROLE[person.role] || person.role} · {COMPANY[person.company]}{!person.active && ' · Disabled'}</span></div></header>
          <ul className="person-facts">
            <li><Mail size={14} /><span>{person.email}</span></li>
            <li><Phone size={14} /><span>{person.phone || <em>Not given</em>}</span></li>
            <li><Crown size={14} /><span>{person.manager ? <>Reports to {person.manager.name || person.manager.email}{!person.manager.joined && <em> (not joined yet)</em>}</> : <em>No manager given</em>}</span></li>
            {person.reports > 0 && <li><Crown size={14} /><span>Manages {person.reports} {person.reports === 1 ? 'person' : 'people'}</span></li>}
            <li><FolderKanban size={14} /><span>{person.working.length ? person.working.map((name) => person.leading.includes(name) ? `${name} (lead)` : name).join(', ') : <em>No projects picked</em>}</span></li>
          </ul>
          {person.role !== 'admin' && !person.profileDone ? <p className="person-pending"><CircleAlert size={14} />Hasn’t filled their profile yet</p>
            : <div className="pcard-progress"><div><span>{person.tasks.done} of {person.tasks.total} tasks done</span>{person.tasks.overdue > 0 && <span className="overdue">{person.tasks.overdue} overdue</span>}</div><div className="progress-track"><span style={{ width: `${percent}%` }} /></div>
              <div className="person-aging"><Hourglass size={13} /><span>Task aging</span><strong>{person.tasks.averageAge}d avg</strong><strong className={person.tasks.oldestAge > 14 ? 'stale' : person.tasks.oldestAge > 7 ? 'old' : ''}>{person.tasks.oldestAge}d oldest</strong></div></div>}
        </article>;
      })}</div>
      {!shown.length && <p className="muted">No one matches.</p>}
    </>}
  </section>;
}
