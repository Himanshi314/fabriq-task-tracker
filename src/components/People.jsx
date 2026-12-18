import { useEffect, useState } from 'react';
import { CircleAlert, Crown, FolderKanban, Hourglass, KeyRound, LayoutGrid, List, Mail, Search, Gauge } from 'lucide-react';
import { api } from '../api.js';
import { ROLE_LABELS } from '../../shared/constants.js';

const COMPANY = { fabriq: 'fabrIQ', mtv: 'MTV' };
const VIEW_KEY = 'people-view';
const savedView = () => { try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'cards'; } catch { return 'cards'; } };
// A project's name with the person's lead role on it, e.g. "Portal (Manager)".
const projectLabel = (person, name) => { const lead = (person.leadRoles || []).find((item) => item.project === name); return lead ? `${name} (${lead.role})` : person.leading.includes(name) ? `${name} (Owner)` : name; };
const initials = (name) => name.split(/\s+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join('').toUpperCase();

// The directory of everyone who has signed up: their contact details, who they report to, their projects and
// how their tasks are going. Everyone can see it; only Super Admins manage accounts (onManage).
export default function People({ onManage, onOpen, search, onSearch }) {
  // Clicking someone opens their overview (only people with tasks, i.e. linked to a person).
  const nameOf = (person) => onOpen && person.ownerId ? <button className="person-open" onClick={() => onOpen(person.ownerId)} title={`Open ${person.name}’s overview`}>{person.name}</button> : person.name;
  const overviewOf = (person) => onOpen && person.ownerId ? <button className="overview-chip" onClick={() => onOpen(person.ownerId)} aria-label={`Overview of ${person.name}`} title={`See ${person.name}’s overview`}><Gauge size={12} />Overview</button> : null;
  const [people, setPeople] = useState(null);
  const [error, setError] = useState('');
  // The top search bar and this page's own search are the same search.
  const [ownQuery, setOwnQuery] = useState('');
  const query = search ?? ownQuery;
  const setQuery = onSearch ?? setOwnQuery;
  const [company, setCompany] = useState('');
  // Cards show everything about a person; the list fits everyone on one screen.
  const [view, setView] = useState(savedView);
  const chooseView = (next) => { setView(next); try { localStorage.setItem(VIEW_KEY, next); } catch { /* only a convenience */ } };
  useEffect(() => {
    let alive = true;
    api('/people').then((result) => { if (alive) setPeople(result.people); }).catch((error) => { if (alive) setError(error.message); });
    return () => { alive = false; };
  }, []);
  const shown = (people || []).filter((person) => (!company || person.company === company)
    && (!query.trim() || [person.name, person.email, person.manager?.email, person.manager?.name, ...person.working].join(' ').toLowerCase().includes(query.trim().toLowerCase())));
  const pending = (people || []).filter((person) => person.role !== 'admin' && !person.profileDone).length;
  return <section className="page-panel" aria-label="People directory">
    <div className="page-panel-head"><div><h1>People Directory</h1><p>Everyone across fabrIQ and MEIL Tech Ventures: how to reach them, who they report to and their projects.</p></div>{onManage && <button className="button" onClick={onManage}><KeyRound size={15} />Manage Access</button>}</div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {!people ? !error && <p className="muted">Loading people…</p> : <>
      <div className="people-summary">
        <div><strong>{people.length}</strong><span>Team Members</span></div>
        <div><strong>{people.filter((p) => p.company === 'fabriq').length}</strong><span>fabrIQ</span></div>
        <div><strong>{people.filter((p) => p.company === 'mtv').length}</strong><span>MTV</span></div>
        <div className={pending ? 'warn' : ''}><strong>{pending}</strong><span>Profile Not Filled</span></div>
      </div>
      <div className="task-toolbar"><div className="search-field"><Search size={17} /><input type="search" placeholder="Search name, email, manager or project…" aria-label="Search people" value={query} onChange={(event) => setQuery(event.target.value)} /></div><select className="owner-filter" aria-label="Filter by company" value={company} onChange={(event) => setCompany(event.target.value)}><option value="">Both companies</option><option value="fabriq">fabrIQ</option><option value="mtv">MEIL Tech Ventures</option></select>
        <div className="view-toggle" role="group" aria-label="Directory view"><button type="button" className={view === 'cards' ? 'active' : ''} aria-pressed={view === 'cards'} onClick={() => chooseView('cards')}><LayoutGrid size={15} />Cards</button><button type="button" className={view === 'list' ? 'active' : ''} aria-pressed={view === 'list'} onClick={() => chooseView('list')}><List size={15} />List</button></div></div>
      {view === 'list' ? <div className="people-table-wrap"><table className="people-table" aria-label="People list">
        <thead><tr><th>#</th><th>Name</th><th>Company</th><th>Access</th><th>Reports to</th><th>Projects</th><th>Tasks</th><th>Overdue</th><th>Avg age</th></tr></thead>
        <tbody>{shown.map((person, index) => { const filled = person.role === 'admin' || person.profileDone; return <tr key={person.id} className={person.active ? '' : 'inactive'}>
          <td className="num">{index + 1}</td>
          <td><div className="pt-name"><span className={`person-avatar small ${person.company}`}>{initials(person.name)}</span><div><strong>{nameOf(person)}{overviewOf(person)}</strong><span>{person.email}</span></div></div></td>
          <td><span className={`company-tag ${person.company}`}>{COMPANY[person.company]}</span></td>
          <td>{ROLE_LABELS[person.role] || person.role}{!person.active && <em> · Disabled</em>}</td>
          <td>{person.manager ? person.manager.name || person.manager.email : <em>—</em>}</td>
          <td title={person.working.map((name) => projectLabel(person, name)).join(', ')}>{person.working.length ? <>{person.working.length}{person.leading.length > 0 && <small> · leads {person.leading.length}</small>}</> : <em>—</em>}</td>
          <td>{filled ? `${person.tasks.done}/${person.tasks.total}` : <em className="pt-pending">Profile not filled</em>}</td>
          <td className={person.tasks.overdue ? 'overdue' : ''}>{filled ? person.tasks.overdue : ''}</td>
          <td>{filled ? `${person.tasks.averageAge}d` : ''}</td>
        </tr>; })}</tbody>
      </table></div> : <>
      <div className="people-grid">{shown.map((person) => {
        const percent = person.tasks.total ? Math.round(person.tasks.done / person.tasks.total * 100) : 0;
        return <article key={person.id} className={`person-card ${person.active ? '' : 'inactive'}`}>
          <header><span className={`person-avatar ${person.company}`}>{initials(person.name)}</span><div><h3>{nameOf(person)}{overviewOf(person)}</h3><span className="person-role">{ROLE_LABELS[person.role] || person.role} · {COMPANY[person.company]}{!person.active && ' · Disabled'}</span></div></header>
          <ul className="person-facts">
            <li><Mail size={14} /><span>{person.email}</span></li>
            <li><Crown size={14} /><span>{person.manager ? <>Reports to {person.manager.name || person.manager.email}{!person.manager.joined && <em> (not joined yet)</em>}</> : <em>No manager given</em>}</span></li>
            {person.reports > 0 && <li><Crown size={14} /><span>Manages {person.reports} {person.reports === 1 ? 'person' : 'people'}</span></li>}
            <li><FolderKanban size={14} /><span>{person.working.length ? person.working.map((name) => projectLabel(person, name)).join(', ') : <em>No projects picked</em>}</span></li>
          </ul>
          {person.role !== 'admin' && !person.profileDone ? <p className="person-pending"><CircleAlert size={14} />Hasn’t filled their profile yet</p>
            : <div className="pcard-progress"><div><span>{person.tasks.done} of {person.tasks.total} Tasks Completed</span>{person.tasks.overdue > 0 && <span className="overdue">{person.tasks.overdue} overdue</span>}</div><div className="progress-track"><span style={{ width: `${percent}%` }} /></div>
              <div className="person-aging"><Hourglass size={13} /><span>Task Ageing</span><strong>{person.tasks.averageAge}d avg</strong><strong className={person.tasks.oldestAge > 14 ? 'stale' : person.tasks.oldestAge > 7 ? 'old' : ''}>{person.tasks.oldestAge}d oldest</strong></div></div>}
        </article>;
      })}</div></>}
      {!shown.length && <p className="muted">No one matches.</p>}
    </>}
  </section>;
}
