import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, ArrowUp, ArrowDown, Search, Download, FileText, RefreshCw, SlidersHorizontal, UsersRound, Activity, LogOut, KeyRound, ChevronDown, ArrowUpRight, CircleCheck, CircleDashed, CircleAlert, Clock3, X, Pencil, Trash2, Eye, UserRoundCheck, Archive, ArchiveRestore, ListChecks, Sun, PartyPopper, FolderKanban, Hourglass, Crown, Maximize2, ChevronsDownUp, ChevronsUpDown, ListPlus, CornerDownRight, Building2, Globe2, Gauge } from 'lucide-react';
import { api, downloadReport } from '../api.js';
import { STATUSES, WAITING, statusClass, summarize, statusLabel } from '../../shared/constants.js';
import { Brand } from './Auth.jsx';
import TaskEditor, { TaskDetails, UpdateTask, DeleteTask, formatDate, formatDateTime } from './TaskEditor.jsx';
import Settings from './Settings.jsx';
import Dependencies from './Dependencies.jsx';
import Projects from './Projects.jsx';
import Requests, { MoveDate, DueHistory, formatDue } from './Requests.jsx';
import MyDay from './MyDay.jsx';
import { isBau, bauOn, bauDays, bauRate, repeatLabel } from '../bau.js';
import { SkyGreeting, StreakChip, CountUp, streakOf, bigConfetti } from './Delight.jsx';
import People from './People.jsx';
import Modal from './Modal.jsx';
import HoverTips from './HoverTips.jsx';
import EmptyArt from './EmptyArt.jsx';
import Skyline from './Skyline.jsx';
import Reactions from './Reactions.jsx';
import { LayoutGrid, CalendarCheck2, TimerReset, CirclePause, CirclePlay, Menu, ChevronUp, CalendarClock, Bell } from 'lucide-react';

const icons = { 'Not started': CircleDashed, 'In progress': Clock3, Blocked: CircleAlert, [WAITING]: Hourglass, Done: CircleCheck };
const deptClass = (name) => ({ HR: 'hr', IT: 'it', Admin: 'admin' })[name] || 'other';
// Picked for "my day" on two or more days and still not done: it keeps getting put off.
// Picked on working days in a row and still not done: it keeps getting put off.
export const pickedAgain = (task) => !task.repeat && task.status !== 'Done' && !task.archivedAt && !task.parkedAt && (task.pickRun || 0) >= 2;
const initials = (name) => name.split(/\s+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join('').toUpperCase();
const GROUP_KEY = 'tracker-group-by';
// Everyone working on a task: the person it was given to and anyone sharing it.
const onTask = (task, id) => task.ownerId === id || (task.partners || []).some((p) => p.ownerId === id);
const peopleOn = (task) => [task.ownerId || 'unassigned', ...(task.partners || []).map((p) => p.ownerId)];
// How long an open task has been going: from the day it was created to today.
export function ageOf(task, today) {
  const start = (task.createdAt || '').slice(0, 10) || task.assigned;
  if (!start || task.status === 'Done' || task.archivedAt) return null;
  return Math.max(0, Math.round((Date.parse(today) - Date.parse(start)) / 86400000));
}
export const AGE_BUCKETS = [['0–3 days', 0, 3, 'fresh'], ['4–7 days', 4, 7, 'warm'], ['8–14 days', 8, 14, 'old'], ['15+ days', 15, Infinity, 'stale']];
const LENS_KEY = 'tracker-lens';
const savedGroup = () => { try { const value = localStorage.getItem(GROUP_KEY); return ['project', 'department'].includes(value) ? value : 'person'; } catch { return 'person'; } };
const ORG_KEY = 'tracker-org-view';
const cheers = ['Nice one!', 'Done and dusted.', 'One less thing to do.', 'Ticked off.', 'Great work!', 'Another one done.'];
const confettiColors = ['#a992c5', '#72a7a3', '#c2a574', '#86a788', '#d7eab4', '#6a96cd', '#e0a28f'];
// A fixed spread of pieces flung upwards from above the toast, then falling away.
const confetti = Array.from({ length: 26 }, (_, index) => {
  const angle = (-160 + Math.random() * 140) * Math.PI / 180;
  const distance = 110 + Math.random() * 120;
  return { '--x': `${Math.cos(angle) * distance}px`, '--y': `${Math.sin(angle) * distance}px`, '--r': `${Math.round(Math.random() * 720 - 360)}deg`, '--d': `${Math.round(Math.random() * 120)}ms`, '--c': confettiColors[index % confettiColors.length] };
});

export default function Tracker({ user, onLogout, onPassword, onProfile }) {
  const [data, setData] = useState(null);
  const [dept, setDept] = useState('');
  const [status, setStatus] = useState('');
  const [attention, setAttention] = useState('');
  const [statusList, setStatusList] = useState('');
  // Filter the list to one age band from the Task aging box.
  const [ageBand, setAgeBand] = useState('');
  const [query, setQuery] = useState('');
  const [owner, setOwner] = useState('');
  // Projects are the task's workstream; the list can be read person by person or project by project.
  const [project, setProject] = useState('');
  const [groupBy, setGroupBy] = useState(savedGroup);
  // People who aren't HR see their own tasks; leads switch to "Projects I lead" for their teams' tasks.
  const [lensChoice, setLensChoice] = useState(() => { try { return ['lead', 'team'].includes(localStorage.getItem(LENS_KEY)) ? localStorage.getItem(LENS_KEY) : 'mine'; } catch { return 'mine'; } });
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
  const [waiting, setWaiting] = useState(null);
  const [projectsOpen, setProjectsOpen] = useState(false);
  // Which page of the workspace is open: the dashboard, all projects, or (Super Admin) the people directory.
  const [page, setPage] = useState('overview');
  // A search belongs to the page it was typed on.
  useEffect(() => { setQuery(''); }, [page]);
  // The account menu and the bell close on a click anywhere else, on Escape, or once an option is chosen.
  useEffect(() => {
    const menus = () => document.querySelectorAll('details.account-menu[open], details.notification-menu[open]');
    const onDown = (event) => { for (const menu of menus()) if (!menu.contains(event.target)) menu.open = false; };
    const onKey = (event) => { if (event.key === 'Escape') for (const menu of menus()) menu.open = false; };
    const onClick = (event) => { const item = event.target.closest?.('.account-dropdown button, .notification-dropdown li button'); if (item) item.closest('details').open = false; };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onClick);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); document.removeEventListener('click', onClick); };
  }, []);
  // Super Admin: look at both companies, or just fabrIQ or just MTV (the page takes that company's colours).
  const [companyLens, setCompanyLens] = useState('');
  // The side menu sits behind the hamburger button for everyone, so the work gets the full width (remembered per device).
  const [sidebarHidden, setSidebarHidden] = useState(() => { try { return localStorage.getItem('tracker-sidebar') !== 'shown'; } catch { return true; } });
  // People whose task lists are folded away in the by-person view.
  const [folded, setFolded] = useState(() => new Set());
  const fold = (key) => setFolded((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  const toggleSidebar = () => setSidebarHidden((hidden) => { try { localStorage.setItem('tracker-sidebar', hidden ? 'shown' : 'hidden'); } catch { /* only a preference */ } return !hidden; });
  const [moving, setMoving] = useState(null);
  const [steppingOut, setSteppingOut] = useState(null);
  const [pending, setPending] = useState(new Set());
  const [exporting, setExporting] = useState('');
  const [lastSynced, setLastSynced] = useState(null);
  const request = useRef(0);
  const listRef = useRef(null);
  // Brings the task list into view, e.g. after a search or clicking a summary tile.
  const showList = () => requestAnimationFrame(() => listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  const admin = user.role === 'admin';
  // Admins run the workspace like Super Admins (except deleting and restricting people). They work from their
  // own tasks, and switch to the Organisation view to see everything the way a Super Admin does.
  const coordinator = user.role === 'coordinator';
  const staff = admin || coordinator;
  const [orgView, setOrgView] = useState(() => { try { return localStorage.getItem(ORG_KEY) === 'org'; } catch { return false; } });
  const orgLens = coordinator && orgView;
  const chooseOrgView = (on) => { setOrgView(on); setOwner(''); setProject(''); setStatus(''); setAttention(''); setView('active'); setCompanyLens(''); try { localStorage.setItem(ORG_KEY, on ? 'org' : 'mine'); } catch { /* only a preference */ } };
  // Who someone is, in one overview: their numbers, on-time rate and projects (from the People views).
  const [personView, setPersonView] = useState('');
  const [subtaskFor, setSubtaskFor] = useState(null);
  // The office screen: the company-wide board, read-only, nothing to click.
  const display = user.role === 'display';
  // Person overviews (and the hover cards) are for Admins, Super Admins and the office display, who see everyone's tasks.
  const canOverview = user.role === 'admin' || user.role === 'coordinator' || display;
  // Everyone except HR admins (assignees and viewers) works from their own tasks.
  const assignee = !admin && !display && !orgLens;
  const canUpdate = staff || assignee;
  // Project leads run their projects' tasks; anyone updates the status of tasks given to them.
  const projectList = useMemo(() => data?.projects || [], [data]);
  const myLeadIds = useMemo(() => new Set(projectList.filter((item) => item.leads.some((lead) => lead.ownerId && lead.ownerId === user.ownerId)).map((item) => item.id)), [projectList, user.ownerId]);
  // People who report to you (they named your email as their manager).
  const teamIds = useMemo(() => new Set(data?.team || []), [data]);
  const leadsOf = useMemo(() => new Map(projectList.map((item) => [item.name, item.leads])), [projectList]);
  const canManage = (task) => staff || myLeadIds.has(task.projectId);
  // Yours if it was given to you or you share it with them.
  const isMine = (task) => Boolean(user.ownerId) && onTask(task, user.ownerId);
  // Each person on a task answers for themselves: the one it's for, or someone sharing it.
  const myShare = (task) => !user.ownerId ? null : task.ownerId === user.ownerId ? { acceptance: task.acceptance, due: task.due, dueTime: task.dueTime, owner: true } : (task.partners || []).find((p) => p.ownerId === user.ownerId) || null;
  const myAnswer = (task) => myShare(task)?.acceptance || '';
  const myDue = (task) => myShare(task)?.due || task.due;
  // Super Admins see the company-wide board and have full control; anyone linked to a person gives anyone a task.
  const superView = admin || display || orgLens;
  const canAdd = display ? false : admin ? data?.superAdminTasks !== false : Boolean(user.ownerId);
  // Admins (and Super Admins) add the company's projects and departments.
  const catalogEditor = admin || user.role === 'coordinator';
  useEffect(() => {
    if (!superView) return undefined;
    document.documentElement.dataset.company = companyLens || 'joint';
    return () => { document.documentElement.dataset.company = 'joint'; };
  }, [superView, companyLens]);
  const asks = (task) => task.assignedById === user.id && (task.acceptance !== 'accepted' || isMine(task));
  const editorMode = (task) => !task ? (staff ? 'full' : 'new') : staff ? 'full' : myLeadIds.has(task.projectId) ? 'lead' : 'ask';
  const canMove = (task) => task.status !== 'Done' && !task.archivedAt && ((canManage(task) && task.acceptance === 'accepted' && Boolean(task.due)) || (isMine(task) && myAnswer(task) === 'accepted' && Boolean(myDue(task))));
  const canStepOut = (task) => isMine(task) && myAnswer(task) === 'accepted' && task.status !== 'Done' && !task.archivedAt;
  const lens = assignee ? (lensChoice === 'lead' && myLeadIds.size > 0 ? 'lead' : lensChoice === 'team' && teamIds.size > 0 ? 'team' : 'mine') : 'all';
  const chooseLens = (value) => { setLensChoice(value); setOwner(''); setProject(''); setDept(''); setStatus(''); setAttention(''); setView('active'); try { localStorage.setItem(LENS_KEY, value); } catch { /* private mode */ } };
  // Your own list needs no people tools; HR and the "Projects I lead" view see several people's tasks.
  const wideView = lens !== 'mine';
  const openTask = (task) => task.archivedAt ? setDetails(task) : canManage(task) || asks(task) ? setEditor({ task }) : isMine(task) && myAnswer(task) === 'accepted' ? setUpdating(task) : setDetails(task);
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
  // An open overview reads fresh numbers straight away, then every 15 seconds while it stays open.
  useEffect(() => {
    if (!personView) return undefined;
    refresh(true).catch(() => {});
    const timer = setInterval(() => { if (document.visibilityState === 'visible') refresh(true).catch(() => {}); }, 15000);
    return () => clearInterval(timer);
  }, [personView, refresh]);
  useEffect(() => { try { localStorage.setItem(GROUP_KEY, groupBy); } catch { /* only a preference */ } }, [groupBy]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(''), 4500); return () => clearTimeout(timer); }, [toast]);
  useEffect(() => { if (!celebration) return; const timer = setTimeout(() => setCelebration(0), 1600); return () => clearTimeout(timer); }, [celebration]);
  async function save(id, body) {
    const before = id && data.tasks.find((task) => task.id === id);
    const result = await api(id ? `/tasks/${id}` : '/tasks', { method: id ? 'PATCH' : 'POST', body }).catch(async (error) => { if (error.status === 409) await refresh(true).catch(() => {}); throw error; });
    request.current++;
    setRefreshing(false);
    setData((current) => ({ ...current, tasks: id ? current.tasks.map((task) => task.id === id ? result.task : task) : [...current.tasks, result.task] }));
    // A subtask's change can finish or reopen its main task, so fetch the latest.
    if (result.task.parentId) refresh(true).catch(() => {});
    // A change into or out of Done moves the task between folders, so say where it went.
    const finished = result.task.status === 'Done';
    if (finished && before && before.status !== 'Done') {
      setCelebration((count) => count + 1);
      // The big moments: the last of today's picks done, or the last open task in a project.
      const after = data.tasks.map((task) => task.id === id ? result.task : task).filter((task) => !task.archivedAt);
      const picks = after.filter((task) => isMine(task) && pickedToday.has(task.id));
      const project = result.task.workstream && after.filter((task) => task.workstream === result.task.workstream && !task.parkedAt);
      if ((pickedToday.has(id) && picks.length > 0 && picks.every((task) => task.status === 'Done')) || (project && project.length > 1 && project.every((task) => task.status === 'Done'))) bigConfetti();
    }
    const sent = result.task.acceptance === 'pending' && (!before || before.ownerId !== result.task.ownerId);
    if (sent) { setToast(`Sent to ${result.task.owner}. They’ll accept it with a date or tell you why not.`); return result.task; }
    setToast(before && (before.status === 'Done') !== finished ? (finished ? `${cheers[Math.floor(Math.random() * cheers.length)]} Task moved to Done.` : 'Task reopened and moved back to Active.') : id ? 'Task updated.' : finished ? 'Task added under Done.' : 'Task added.');
    return result.task;
  }
  // Subtasks typed in the task form are added one by one under the task just saved.
  async function addSubtasks(parent, rows) {
    let made = 0;
    try {
      for (const row of rows) { await api('/tasks', { method: 'POST', body: { title: row.title.trim(), departmentId: parent.departmentId, workstream: parent.workstream, status: 'Not started', priority: parent.priority, ownerId: row.ownerId, assigned: row.ownerId && row.ownerId === user.ownerId ? (row.due && row.due < data.today ? row.due : data.today) : '', due: row.due, notes: '', partners: [], parentId: parent.id } }); made++; }
      setToast(`${parent.title}: ${made} ${made === 1 ? 'subtask' : 'subtasks'} added.`);
    } catch (error) {
      setToast(`${parent.title} is saved${made ? ` with ${made} ${made === 1 ? 'subtask' : 'subtasks'}` : ''}, but “${rows[made].title.trim()}” wasn’t added: ${error.message}`);
    } finally {
      await refresh(true).catch(() => {});
    }
  }
  // Tick a BAU task off for today (or untick it).
  async function tickBau(task, done) {
    const key = `bau:${task.id}`;
    setPending((previous) => new Set(previous).add(key));
    try {
      const result = await api(`/tasks/${task.id}/bau`, { method: 'POST', body: { done } });
      const others = (data.bauLog || []).filter((item) => !(item.day === result.day && item.ownerId === user.ownerId));
      const bauLog = [...others, ...result.bauLog];
      setData((current) => ({ ...current, bauLog }));
      if (done) {
        const due = allLive.filter((item) => isBau(item) && isMine(item) && myAnswer(item) === 'accepted' && item.status !== 'Done' && !item.parkedAt && bauOn(item.repeat, result.day));
        const ticked = new Set(result.bauLog.filter((item) => item.day === result.day).map((item) => item.taskId));
        if (due.length > 1 && due.every((item) => ticked.has(item.id))) { bigConfetti(); setToast('All your BAU is done for today.'); } else setCelebration((count) => count + 1);
      }
    } catch (error) { setToast(error.message); }
    finally { setPending((previous) => { const next = new Set(previous); next.delete(key); return next; }); }
  }
  async function changeStatus(task, value) {
    // "Dependent on others" comes from saying who the task waits on, so picking it opens that instead.
    if (value === WAITING && !(data.dependencies || []).some((item) => item.taskId === task.id && !item.resolvedAt)) { setWaiting(task); setToast('Add who this is waiting on. The status changes to “Dependent on others” by itself.'); return; }
    // Completing needs a start and a due date, so open the task to add them first.
    if (value === 'Done' && !isBau(task) && (!task.assigned || !task.due)) { setToast('Add a start date and a due date before marking this Completed.'); openTask(task); return; }
    setPending((previous) => new Set(previous).add(task.id));
    try { await save(task.id, { status: value, version: task.version }); }
    catch (error) { setToast(error.message); }
    finally { setPending((previous) => { const next = new Set(previous); next.delete(task.id); return next; }); }
  }
  // Park a task for later (or bring it back): it leaves Active for the Parked folder, keeping its status.
  async function setParked(task, park) {
    setPending((previous) => new Set(previous).add(task.id));
    try {
      const result = await api(`/tasks/${task.id}/${park ? 'park' : 'unpark'}`, { method: 'POST', body: { version: task.version } }).catch(async (error) => { if (error.status === 409) await refresh(true).catch(() => {}); throw error; });
      request.current++;
      setRefreshing(false);
      setData((current) => ({ ...current, tasks: current.tasks.map((item) => item.id === task.id ? result.task : item), todayPicks: park ? (current.todayPicks || []).filter((item) => item.taskId !== task.id) : current.todayPicks }));
      setToast(park ? 'Parked for later. You’ll find it under Parked.' : 'Back on the active list.');
    } catch (error) { setToast(error.message); }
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
  // Dependencies: add who a task waits on, resolve once unblocked.
  async function addDependency(task, body) {
    const result = await api(`/tasks/${task.id}/dependencies`, { method: 'POST', body });
    setData((current) => ({ ...current, dependencies: [...(current.dependencies || []), result.dependency], tasks: current.tasks.map((item) => item.id === result.task?.id ? result.task : item) }));
    setToast(`${result.dependency.waitingOn} will see this as waiting on them.${result.task?.status === WAITING && task.status !== WAITING ? ' Status set to Dependent on others.' : ''}`);
  }
  async function resolveDependency(item, body) {
    const result = await api(`/dependencies/${item.id}/resolve`, { method: 'POST', body });
    const before = data.tasks.find((entry) => entry.id === item.taskId);
    setData((current) => ({ ...current, dependencies: current.dependencies.map((entry) => entry.id === item.id ? result.dependency : entry), tasks: current.tasks.map((entry) => entry.id === result.task?.id ? result.task : entry) }));
    setToast(`No longer waiting on ${item.waitingOn}.${before?.status === WAITING && result.task && result.task.status !== WAITING ? ` Back to ${result.task.status}.` : ''}`);
  }
  // Projects: start one, choose to lead one, step down or (HR) remove a lead.
  const putProject = (project) => setData((current) => ({ ...current, projects: [...current.projects.filter((item) => item.id !== project.id), project] }));
  async function createProject(name) { const { project } = await api('/projects', { method: 'POST', body: { name } }); putProject(project); setToast(project.leads.some((lead) => lead.ownerId === user.ownerId) ? `${project.name} added. You own it.` : `${project.name} added.`); }
  async function leadProject(project, roleId = 'owner') { const result = await api(`/projects/${project.id}/lead`, { method: 'POST', body: { roleId } }); putProject(result.project); const role = (data?.leadRoles || []).find((r) => r.id === roleId)?.name || 'Owner'; setToast(`You now lead ${project.name} as ${role}.`); if (assignee) refresh(true).catch(() => {}); }
  // Super Admins add or remove lead roles (Owner, Manager, Technical Lead, ...).
  async function addLeadRole(name) { const result = await api('/lead-roles', { method: 'POST', body: { name } }); setData((current) => ({ ...current, leadRoles: result.leadRoles })); setToast(`Added the ${name} role.`); }
  async function deleteLeadRole(role) { const result = await api(`/lead-roles/${role.id}`, { method: 'DELETE', body: {} }); setData((current) => ({ ...current, leadRoles: result.leadRoles })); setToast(`Removed the ${role.name} role.`); }
  async function removeLead(project, lead) { const result = await api(`/projects/${project.id}/leads/${lead.ownerId}`, { method: 'DELETE', body: {} }); putProject(result.project); setToast(lead.ownerId === user.ownerId ? `You were removed as owner of ${project.name}.` : `${lead.name} was removed as owner of ${project.name}.`); if (assignee) refresh(true).catch(() => {}); }
  async function assignLead(project, person, roleId) { const result = await api(`/projects/${project.id}/leads`, { method: 'POST', body: { ownerId: person.id, roleId } }); putProject(result.project); const role = (data?.leadRoles || []).find((r) => r.id === roleId)?.name || 'Owner'; setToast(`${person.name} now leads ${project.name} as ${role}.`); }
  async function changeLeadRole(project, lead, roleId) { const result = await api(`/projects/${project.id}/leads/${lead.ownerId}`, { method: 'PATCH', body: { roleId } }); putProject(result.project); const role = (data?.leadRoles || []).find((r) => r.id === roleId)?.name || 'Owner'; setToast(lead.ownerId === user.ownerId ? `You’re now ${role} of ${project.name}.` : `${lead.name} is now ${role} of ${project.name}.`); }
  async function transferProject(project, from, to) { const result = await api(`/projects/${project.id}/transfer`, { method: 'POST', body: { fromOwnerId: from.ownerId, toOwnerId: to.id } }); putProject(result.project); setToast(`${project.name} now belongs to ${to.name}.`); refresh(true).catch(() => {}); }
  async function addDepartment(name) { await api('/departments', { method: 'POST', body: { name } }); setToast(`${name} department added.`); await refresh(true); }
  // Asks: the receiver accepts (committing to a date) or declines; the asker resends or withdraws.
  const putTask = (task) => { request.current++; setRefreshing(false); setData((current) => ({ ...current, tasks: current.tasks.map((item) => item.id === task.id ? task : item) })); };
  async function acceptTask(task, body) { const result = await api(`/tasks/${task.id}/accept`, { method: 'POST', body: { ...body, version: task.version } }); putTask(result.task); setToast(`Accepted. You’ve committed to ${formatDue(result.task.due, result.task.dueTime)}.`); }
  async function declineTask(task, body) { const result = await api(`/tasks/${task.id}/decline`, { method: 'POST', body: { ...body, version: task.version } }); putTask(result.task); setToast(`Declined. ${task.assignedBy || 'They'} will see your reason.`); }
  async function resendTask(task, ownerId) { const result = await api(`/tasks/${task.id}`, { method: 'PATCH', body: { ownerId, version: task.version } }); putTask(result.task); setToast(result.task.acceptance === 'pending' ? `Sent to ${result.task.owner}.` : 'It’s yours now.'); }
  async function withdrawTask(task) { const result = await api(`/tasks/${task.id}/archive`, { method: 'POST', body: { version: task.version } }); putTask(result.task); setToast('Ask withdrawn. It’s kept under Archived.'); }
  // Daily to-do list: pick your own tasks for today, or take them off.
  async function pickToday(task, picked) {
    const key = `pick:${task.id}`;
    setPending((previous) => new Set(previous).add(key));
    try {
      const result = await api(`/tasks/${task.id}/today`, { method: 'POST', body: { picked } });
      setData((current) => ({ ...current, todayPicks: [...(current.todayPicks || []).filter((item) => item.ownerId !== user.ownerId || item.day !== result.day), ...result.todayPicks] }));
      setToast(picked ? `Added to today: ${task.title}` : `Taken off today: ${task.title}`);
    } catch (error) { setToast(error.message); }
    finally { setPending((previous) => { const next = new Set(previous); next.delete(key); return next; }); }
  }
  async function stepOut(task, reason) { const result = await api(`/tasks/${task.id}/withdraw`, { method: 'POST', body: { reason, version: task.version } }); putTask(result.task); setToast(`You stepped out of ${task.title}. ${task.assignedBy || 'Whoever gave it'} and your manager have been told why.`); refresh(true).catch(() => {}); }
  async function reask(task, person) { const result = await api(`/tasks/${task.id}/people/${person.ownerId}/reask`, { method: 'POST', body: { version: task.version } }); putTask(result.task); setToast(`Asked ${person.name} again.`); }
  async function readNotifications(ids) { const result = await api('/notifications/read', { method: 'POST', body: ids ? { ids } : {} }); setData((current) => current ? { ...current, notifications: result } : current); }
  async function moveDate(task, body) {
    // Save against the latest copy: the list may have refreshed while the window was open.
    const latest = data?.tasks.find((item) => item.id === task.id) || task;
    const result = await api(`/tasks/${task.id}/due`, { method: 'POST', body: { ...body, version: latest.version } });
    putTask(result.task);
    refresh(true).catch(() => {});
    setToast(`Date moved to ${formatDue(result.task.due, result.task.dueTime)}.`);
  }
  async function exportFile(format) {
    setExporting(format);
    try { await downloadReport(format, dept, data.today); setToast(format === 'csv' ? 'Excel CSV downloaded.' : 'PDF report downloaded.'); }
    catch (error) { setToast(error.message); }
    finally { setExporting(''); }
  }
  // Archived tasks stay in the system but leave the active list, progress and reports.
  const dependencies = useMemo(() => data?.dependencies || [], [data]);
  const depsByTask = useMemo(() => { const map = new Map(); for (const item of dependencies) { if (!map.has(item.taskId)) map.set(item.taskId, []); map.get(item.taskId).push(item); } return map; }, [dependencies]);
  const openDeps = useMemo(() => dependencies.filter((item) => !item.resolvedAt), [dependencies]);
  // Open dependencies on a person: things other people are waiting on them for.
  const waitingOnPerson = useMemo(() => { const map = new Map(); for (const item of openDeps) map.set(item.waitingOnId, (map.get(item.waitingOnId) || 0) + 1); return map; }, [openDeps]);
  const waitingOnMe = assignee ? openDeps.filter((item) => item.waitingOnId === user.ownerId) : [];
  const canEditDeps = (task) => staff || myLeadIds.has(task.projectId) || isMine(task);
  const pickedToday = useMemo(() => new Set((data?.todayPicks || []).map((item) => item.taskId)), [data?.todayPicks]);
  const canPick = (task) => !isBau(task) && isMine(task) && myAnswer(task) === 'accepted' && task.status !== 'Done' && !task.archivedAt && !task.parkedAt;
  const dueHistory = (id) => (data?.dueChanges || []).filter((item) => item.taskId === id);
  // Everything this person can open (for requests and My day), and the part this view shows.
  const allLive = useMemo(() => (data?.tasks || []).filter((task) => !task.archivedAt), [data]);
  const inLens = useCallback((task) => lens === 'all' || (lens === 'mine' ? Boolean(user.ownerId) && onTask(task, user.ownerId) : lens === 'team' ? [...teamIds].some((id) => onTask(task, id)) : myLeadIds.has(task.projectId)), [lens, user.ownerId, myLeadIds, teamIds]);
  const ownerCompany = useMemo(() => new Map((data?.owners || []).map((owner) => [owner.id, owner.company || ''])), [data?.owners]);
  const companyOf = useCallback((task) => ownerCompany.get(task.ownerId) || '', [ownerCompany]);
  // BAU tasks never finish, so the numbers leave them out; they're listed in Active and ticked off in My Day.
  const bothLive = useMemo(() => allLive.filter((task) => !isBau(task) && inLens(task)), [allLive, inLens]);
  const live = useMemo(() => companyLens ? bothLive.filter((task) => companyOf(task) === companyLens) : bothLive, [bothLive, companyLens, companyOf]);
  // Department and project filters combine: a department, a project, or a project within a department.
  const inScope = useCallback((task) => (!dept || task.departmentId === dept) && (!project || task.workstream === project), [dept, project]);
  const projects = useMemo(() => [...new Set(live.filter((task) => !dept || task.departmentId === dept).map((task) => task.workstream).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [live, dept]);
  const current = useMemo(() => live.filter(inScope), [live, inScope]);
  const bauCurrent = allLive.filter((task) => isBau(task) && inLens(task) && (!companyLens || companyOf(task) === companyLens) && inScope(task));
  const archived = useMemo(() => (data?.tasks || []).filter((task) => task.archivedAt && inScope(task) && inLens(task)), [data, inScope, inLens]);
  // Done tasks leave the active list for their own folder but still count towards progress and reports.
  // Parked tasks wait for later: out of Active, progress, overdue and aging until they're brought back.
  const parked = current.filter((task) => task.parkedAt && task.status !== 'Done');
  const working = current.filter((task) => !task.parkedAt || task.status === 'Done');
  const open = working.filter((task) => task.status !== 'Done');
  const done = current.filter((task) => task.status === 'Done');
  const folders = [{ id: 'active', name: 'Active', Icon: ListChecks, tasks: [...open, ...bauCurrent.filter((task) => task.status !== 'Done' && !task.parkedAt)] }, { id: 'done', name: 'Completed', Icon: CircleCheck, tasks: [...done, ...bauCurrent.filter((task) => task.status === 'Done')] }, ...(lens === 'mine' ? [] : [{ id: 'archived', name: 'Archived', Icon: Archive, tasks: archived }]), { id: 'parked', name: 'Parked for Later', Icon: CirclePause, tasks: [...parked, ...bauCurrent.filter((task) => task.parkedAt && task.status !== 'Done')] }];
  const inArchive = view === 'archived';
  const scoped = (folders.find((folder) => folder.id === view) || folders[0]).tasks;
  const summary = summarize(working, data?.today || '');
  // What needs the signed-in person's answer or follow-up.
  const incoming = allLive.filter((task) => isMine(task) && myAnswer(task) === 'pending');
  // Who still has to answer (or declined) a task the signed-in person gave out.
  const answersOf = (task) => [
    ...(task.ownerId && task.ownerId !== user.ownerId ? [{ ownerId: task.ownerId, name: task.owner, acceptance: task.acceptance, declineReason: task.declineReason, respondedAt: task.respondedAt, due: task.due, main: true }] : []),
    ...(task.partners || []).filter((p) => p.ownerId !== user.ownerId),
  ];
  const outgoing = allLive.filter((task) => task.assignedById === user.id && answersOf(task).some((person) => person.acceptance !== 'accepted'));
  // My day: what I picked for today (kept even once done, so the day's progress shows), and what I could pick.
  const peekOf = (ownerId) => {
    const theirs = (data?.tasks || []).filter((task) => !task.archivedAt && !isBau(task) && onTask(task, ownerId) && (!task.parkedAt || task.status === 'Done'));
    const openOnes = theirs.filter((task) => task.status !== 'Done');
    const person = data?.owners.find((item) => item.id === ownerId);
    return { company: person?.company === 'mtv' ? 'MEIL Tech Ventures' : person?.company === 'fabriq' ? 'fabrIQ' : '', open: openOnes.length, overdue: openOnes.filter((task) => task.due && task.due < data.today).length, dueToday: openOnes.filter((task) => task.due === data.today).length, percent: theirs.length ? Math.round((theirs.length - openOnes.length) / theirs.length * 100) : 0, streak: streakOf(theirs.filter((task) => task.status === 'Done'), data.today) };
  };
  const myStreak = user.ownerId && data ? streakOf(data.tasks.filter((task) => isMine(task) && task.status === 'Done' && !task.archivedAt && !isBau(task)), data.today) : null;
  const myPicks = (data?.tasks || []).filter((task) => isMine(task) && pickedToday.has(task.id) && !task.archivedAt);
  // The week at a glance: tasks finished each day, Monday to Sunday, and the numbers in the top tiles.
  const week = (() => {
    if (!data) return [];
    const [y, m, d] = data.today.split('-').map(Number);
    const today = new Date(y, m - 1, d);
    const monday = new Date(y, m - 1, d - (today.getDay() + 6) % 7);
    return [...Array(7)].map((_, index) => {
      const day = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + index);
      const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
      return { key, label: ['M', 'T', 'W', 'T', 'F', 'S', 'S'][index], name: day.toLocaleDateString('en-IN', { weekday: 'long' }), future: key > data.today, today: key === data.today, done: live.filter((task) => task.status === 'Done' && (task.updatedAt || '').slice(0, 10) === key).length };
    });
  })();
  const weekDone = week.reduce((sum, day) => sum + day.done, 0);
  const weekMax = Math.max(1, ...week.map((day) => day.done));
  const liveIds = new Set(live.map((task) => task.id));
  const plannedToday = (data?.todayPicks || []).filter((item) => liveIds.has(item.taskId));
  const plannedDone = plannedToday.filter((item) => live.find((task) => task.id === item.taskId)?.status === 'Done').length;
  const activeProjects = new Set(live.filter((task) => task.status !== 'Done' && task.workstream).map((task) => task.workstream)).size;
  // fabrIQ and MTV side by side for the Super Admin: how a number splits between the two companies.
  const splitBy = (keep, count = (tasks) => tasks.length) => ['fabriq', 'mtv'].map((company) => count(bothLive.filter(inScope).filter((task) => companyOf(task) === company && keep(task))));
  const dueToday = open.filter((task) => task.due === data?.today).length;
  const moves = live.reduce((sum, task) => sum + (task.dueChanges || 0), 0);
  // Task aging: how long the open tasks in view have been going.
  const aged = live.filter((task) => !task.parkedAt).map((task) => ({ task, age: data ? ageOf(task, data.today) : null })).filter((item) => item.age !== null);
  const ageAverage = aged.length ? Math.round(aged.reduce((sum, item) => sum + item.age, 0) / aged.length) : 0;
  const oldest = aged.reduce((max, item) => !max || item.age > max.age ? item : max, null);
  const ageCounts = AGE_BUCKETS.map(([name, low, high, tone]) => ({ name, tone, count: aged.filter((item) => item.age >= low && item.age <= high).length }));
  const pickable = allLive.filter((task) => canPick(task) && !isBau(task));
  // Today's BAU for the signed-in person: accepted, running, and due today by its repeat days.
  const bauDoneToday = new Set((data?.bauLog || []).filter((item) => item.day === data.today && item.ownerId === user.ownerId).map((item) => item.taskId));
  const myBau = data ? allLive.filter((task) => isBau(task) && isMine(task) && myAnswer(task) === 'accepted' && task.status !== 'Done' && !task.parkedAt && bauOn(task.repeat, data.today)).map((task) => ({ task, done: bauDoneToday.has(task.id) })) : [];
  const late = allLive.filter((task) => isMine(task) && myAnswer(task) === 'accepted' && task.status !== 'Done' && myDue(task) && myDue(task) < (data?.today || ''));
  const repeatCount = (folders.find((folder) => folder.id === 'active') || folders[0]).tasks.filter(pickedAgain).length;
  const shown = scoped.filter((task) => (!ageBand || (() => { const age = ageOf(task, data.today); const band = AGE_BUCKETS.find(([name]) => name === ageBand); return age !== null && age >= band[1] && age <= band[2]; })()) && (!status || task.status === status) && (!owner || (owner === 'unassigned' ? !task.ownerId : task.ownerId === owner)) && (!attention || (attention === 'overdue' ? task.status !== 'Done' && task.due && task.due < data.today : attention === 'today' ? task.status !== 'Done' && task.due === data.today : attention === 'week' ? task.status === 'Done' && week.some((day) => day.key === (task.updatedAt || '').slice(0, 10)) : attention === 'myday' ? pickedToday.has(task.id) : attention === 'repeat' ? pickedAgain(task) : attention === 'bau' ? isBau(task) : task.status !== 'Done' && !task.due)) && (!query.trim() || [task.title, task.department, task.workstream, task.owner, task.assignedBy, task.notes].join(' ').toLowerCase().includes(query.trim().toLowerCase())));
  // Your own tasks are grouped by project; only views of several people offer grouping by person.
  const byPerson = wideView && groupBy === 'person';
  const byDept = groupBy === 'department';
  const keyOf = (task) => byPerson ? task.ownerId || 'unassigned' : byDept ? task.department || 'No department' : task.workstream || 'No project';
  // A shared task sits under each person working on it.
  const keysOf = (task) => byPerson ? peopleOn(task) : [keyOf(task)];
  const groups = new Map();
  for (const task of shown) for (const key of keysOf(task)) { if (!groups.has(key)) groups.set(key, []); groups.get(key).push(task); }
  // Active and Done each hold part of a group, so its count covers the whole group.
  // Overall progress split by project, biggest first.
  const projectProgress = (() => { const by = new Map(); for (const task of working) { const name = task.workstream || 'No project'; const item = by.get(name) || { name, done: 0, total: 0 }; item.total++; if (task.status === 'Done') item.done++; by.set(name, item); } return [...by.values()].map((item) => ({ ...item, pct: Math.round(item.done / item.total * 100) })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)); })();
  // BAU due today in view: each person on each task counts once.
  const bauToday = (() => { const log = new Set((data?.bauLog || []).filter((item) => item.day === data?.today).map((item) => `${item.taskId}:${item.ownerId}`)); let due = 0, done = 0; for (const task of bauCurrent) { if (task.status === 'Done' || task.parkedAt || !bauOn(task.repeat, data.today)) continue; const people = [task.acceptance === 'accepted' ? task.ownerId : '', ...(task.partners || []).filter((p) => p.acceptance === 'accepted').map((p) => p.ownerId)].filter((id) => id && (lens !== 'mine' || id === user.ownerId)); for (const id of people) { due++; if (log.has(`${task.id}:${id}`)) done++; } } return { due, done, tasks: bauCurrent.filter((task) => task.status !== 'Done' && !task.parkedAt).length }; })();
  const progress = new Map();
  for (const task of inArchive || view === 'parked' ? shown : working) for (const key of keysOf(task)) { const count = progress.get(key) || { done: 0, total: 0, overdue: 0, waiting: 0, projects: new Set(), next: '' }; count.total++; if (task.status === 'Done') count.done++; else if (task.due) { if (task.due < data.today) count.overdue++; else if (!count.next || task.due < count.next) count.next = task.due; } count.projects.add(task.workstream); if (task.status !== 'Done') count.waiting += (depsByTask.get(task.id) || []).filter((item) => !item.resolvedAt).length; progress.set(key, count); }
  // A group can hold only BAU tasks, which aren't counted: it still gets (empty) numbers.
  for (const task of shown) for (const key of keysOf(task)) if (!progress.has(key)) progress.set(key, { done: 0, total: 0, overdue: 0, waiting: 0, projects: new Set([task.workstream]), next: '' });
  // One task row, the same on the dashboard and in a person's overview.
  const bauTicked = (task) => (data?.bauLog || []).some((item) => item.taskId === task.id && item.day === data.today && item.ownerId === (isMine(task) ? user.ownerId : task.ownerId));
  const canTickBau = (task) => isBau(task) && isMine(task) && myAnswer(task) === 'accepted' && task.status !== 'Done' && !task.parkedAt && !task.archivedAt && bauOn(task.repeat, data.today);
  const rowFor = (task, sub = false, open = null, person = true) => <TaskRow bauDone={isBau(task) && bauTicked(task)} canBau={canTickBau(task)} bauPending={pending.has(`bau:${task.id}`)} onBau={(value) => tickBau(task, value)} key={task.id} sub={sub} subCount={subCount(task)} canAddSub={canAddSub(task)} onAddSub={() => setSubtaskFor(task)} timeline={superView} picked={pickedToday.has(task.id)} canPick={canPick(task)} pickPending={pending.has(`pick:${task.id}`)} onPick={(value) => pickToday(task, value)} byPerson={person} task={task} admin={canManage(task)} canDelete={admin} canUpdate={canManage(task) || (isMine(task) && myAnswer(task) === 'accepted')} canMove={canMove(task)} onMove={() => setMoving(task)} canStepOut={canStepOut(task)} onStepOut={() => setSteppingOut(task)} today={data.today} pending={pending.has(task.id)} onStatus={(status) => changeStatus(task, status)} onOpen={() => (open ? open(task) : openTask(task))} onArchive={() => setArchived(task, !task.archivedAt)} canPark={canManage(task) || isMine(task)} onPark={() => setParked(task, !task.parkedAt)} onDelete={() => setDeleting(task)} deps={depsByTask.get(task.id) || []} canEditDeps={canEditDeps(task)} onDeps={() => setWaiting(task)} />;
  // The tasks behind a status card, opened in a window like a person's overview.
  const statusTasks = (value) => value === 'bau' ? bauCurrent.filter((task) => task.status !== 'Done' && !task.parkedAt) : working.filter((task) => task.status === value && (value === 'Done' || !task.parkedAt));
  const showInList = (value) => { setStatusList(''); if (value === 'Done') { openFolder('done'); return; } setView('active'); if (value === 'bau') { setStatus(''); setAttention('bau'); } else { setAttention(''); setStatus(value); } };
  // Move a person one place up or down on the office display, and save the whole order.
  async function movePerson(ownerId, step) {
    const people = ordered.map(([key]) => key).filter((key) => key !== 'unassigned');
    const from = people.indexOf(ownerId);
    const to = from + step;
    if (from < 0 || to < 0 || to >= people.length) return;
    [people[from], people[to]] = [people[to], people[from]];
    try { const result = await api('/owners/display-order', { method: 'PUT', body: { ids: people } }); setData((current) => ({ ...current, owners: result.owners })); }
    catch (error) { setToast(error.message); }
  }
  const ownerName = (id) => id === 'unassigned' ? 'Unassigned' : data.owners.find((item) => item.id === id)?.name || 'Unknown';
  // People are listed by name, with unassigned work last.
  // Collapse All folds every person's list at once, leaving names and progress.
  // Person groups fold by person id, project groups by name (kept apart with a prefix).
  const foldKey = (key) => byPerson ? key : `${byDept ? 'department' : 'project'}:${key}`;
  const allFolded = () => ordered.length > 0 && ordered.every(([key]) => folded.has(foldKey(key)));
  // On the office display people follow its presenting order (set there with the arrows); everywhere else, by name.
  const orderOf = (id) => display ? data.owners.find((item) => item.id === id)?.displayOrder ?? Infinity : 0;
  const ordered = [...groups].sort(([a], [b]) => byDept ? a.localeCompare(b) : !byPerson ? 0 : a === 'unassigned' ? 1 : b === 'unassigned' ? -1 : (orderOf(a) - orderOf(b)) || ownerName(a).localeCompare(ownerName(b)));
  // Subtasks: how far along each main task is, and each subtask listed right under its main task.
  const subsOf = useMemo(() => { const map = new Map(); for (const task of data?.tasks || []) if (task.parentId && !task.archivedAt) { if (!map.has(task.parentId)) map.set(task.parentId, []); map.get(task.parentId).push(task); } return map; }, [data?.tasks]);
  const subCount = (task) => { const subs = subsOf.get(task.id) || []; return { total: subs.length, done: subs.filter((item) => item.status === 'Done').length }; };
  const arrange = (tasks) => {
    const here = new Set(tasks.map((task) => task.id));
    const rows = [];
    for (const task of tasks) {
      if (task.parentId && here.has(task.parentId)) continue;
      rows.push({ task, sub: false });
      for (const child of tasks.filter((item) => item.parentId === task.id)) rows.push({ task: child, sub: true });
    }
    return rows;
  };
  const canAddSub = (task) => canAdd && !task.parentId && !task.archivedAt && task.status !== 'Done' && (canManage(task) || isMine(task) || task.assignedById === user.id);
  const filters = status || attention || query || owner || project || ageBand;
  const clearFilters = () => { setStatus(''); setAttention(''); setQuery(''); setOwner(''); setProject(''); setAgeBand(''); };
  const openFolder = (id) => { setView(id); if (id !== 'active') { setStatus(''); setAttention(''); } };
  // A summary tile shows its tasks in the list below: open, due today, overdue or completed this week.
  const showTiles = (kind) => { setPage('overview'); setStatus(''); setAgeBand(''); setQuery(''); setAttention(kind); setView(kind === 'week' ? 'done' : 'active'); showList(); };
  const allDone = view === 'active' && !open.length && done.length > 0;
  // The night city: a window lights up per task you finished this week; quiet after two working days with nothing done.
  const weekKeys = new Set(week.map((day) => day.key));
  const mineDone = (data?.tasks || []).filter((task) => isMine(task) && task.status === 'Done' && !isBau(task));
  const cityLit = mineDone.filter((task) => weekKeys.has((task.updatedAt || '').slice(0, 10))).length;
  const cityOpen = allLive.filter((task) => isMine(task) && task.status !== 'Done' && !task.parkedAt && !isBau(task)).length;
  const lastDone = mineDone.reduce((latest, task) => ((task.updatedAt || '').slice(0, 10) > latest ? (task.updatedAt || '').slice(0, 10) : latest), '');
  const cityQuiet = Boolean(data) && cityOpen > 0 && lastDone < workdayBefore(workdayBefore(data.today));
  const showCity = Boolean(user.ownerId) && !display && Boolean(data);
  const cityLitTasks = mineDone.filter((task) => weekKeys.has((task.updatedAt || '').slice(0, 10))).sort((x, y) => (x.updatedAt || '').localeCompare(y.updatedAt || '')).map((task) => ({ title: task.title, at: task.updatedAt }));
  const cityTodo = allLive.filter((task) => isMine(task) && task.status !== 'Done' && !task.parkedAt && !isBau(task)).sort((x, y) => (x.due || '9999').localeCompare(y.due || '9999')).map((task) => task.title);
  // Tasks you gave others, so their avatar can pop up when they accept.
  const givenAsks = useMemo(() => (data?.tasks || []).filter((task) => task.assignedById === user.id && !task.archivedAt).flatMap((task) => answersOf(task).map((person) => ({ id: task.id, title: task.title, who: person.name || 'Someone', accepted: person.acceptance === 'accepted' }))), [data, user.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [emptyTitle, emptyText] = filters ? ['No tasks match these filters.', 'Try another search or clear the filters.']
    : inArchive ? ['Nothing archived yet.', 'Archive tasks that are no longer needed. They stay here and can be restored any time.']
    : view === 'parked' ? ['Nothing parked.', 'Park a task that can wait with the pause button on its row. It comes back with one click.']
    : view === 'done' ? ['Nothing done yet.', 'Tasks move here when their status is set to Done.']
    : allDone ? ['All done here.', `Every ${assignee ? 'task assigned to you' : 'task'} is finished. You’ll find them under Done.`]
    : assignee ? ['Nothing assigned to you yet.', 'Tasks HR assigns to you will appear here.'] : ['A fresh start.', 'Add your first task to get this department moving.'];
  // Task ageing: in the Super Admin's tighter overview it sits beside the top tiles.
  const agingCard = data && <>
        <section className="aging-card" aria-label="Task Ageing">
          <div className="aging-head"><span className="stat-icon dark"><Hourglass size={16} /></span><div><h3>Task Ageing</h3><span>Distribution of open tasks by age since creation.</span></div></div>
          <div className="aging-main"><strong>{ageAverage}<small>{ageAverage === 1 ? 'day' : 'days'}</small></strong><span>Average Age · {aged.length} open</span></div>
          <div className="aging-bands">{ageCounts.map((band) => <button key={band.name} className={`aging-band ${band.tone} ${ageBand === band.name ? 'selected' : ''}`} aria-pressed={ageBand === band.name} disabled={!band.count && ageBand !== band.name} onClick={() => { setAgeBand(ageBand === band.name ? '' : band.name); setView('active'); }}><strong>{band.count}</strong><span>{band.name}</span></button>)}</div>
        </section>
  </>;
  return <>
    <HoverTips />{!display && <Reactions asks={givenAsks} />}
    <div className={`app-shell ${sidebarHidden || display ? 'sidebar-hidden' : ''} ${display ? 'display-mode' : ''}`}>
    <aside className={`sidebar ${showCity ? 'has-skyline' : ''}`} aria-label="Workspace navigation">
      {!admin && <div className="sidebar-brand"><Brand company={user.company || 'fabriq'} /></div>}
      <span className="sidebar-label">Main</span>
      <nav className="sidebar-nav">
        <button className={page === 'overview' ? 'active' : ''} aria-current={page === 'overview' ? 'page' : undefined} onClick={() => setPage('overview')}><LayoutGrid size={17} />Dashboard</button>
        <button className={page === 'projects' ? 'active' : ''} aria-current={page === 'projects' ? 'page' : undefined} onClick={() => setPage('projects')}><FolderKanban size={17} />Projects & Owners</button>
        <button className={page === 'people' ? 'active' : ''} aria-current={page === 'people' ? 'page' : undefined} onClick={() => setPage('people')}><UsersRound size={17} />People Directory</button>
      </nav>
      <span className="sidebar-label">Tools</span>
      <nav className="sidebar-nav">
        {staff && <button onClick={() => setSettings('users')}><KeyRound size={17} />Access & Logins</button>}
        {!display && <button onClick={() => setSettings('activity')}><Activity size={17} />Activity Log</button>}
        <button onClick={onProfile}><UserRoundCheck size={17} />My Details</button>
        <button onClick={onPassword}><TimerReset size={17} />Change Password</button>
      </nav>
      <button className="sidebar-logout" onClick={onLogout}><LogOut size={17} />Log Out</button>
      {showCity && <Skyline done={cityLit} goal={cityLit + cityOpen} quiet={cityQuiet} litTasks={cityLitTasks} todo={cityTodo} />}
    </aside>
    <div className="shell-main">
    {!superView && <header className="topbar"><div className="topbar-inner"><button className="icon-button sidebar-toggle" onClick={toggleSidebar} aria-label={sidebarHidden ? 'Show menu' : 'Hide menu'} title={sidebarHidden ? 'Show menu' : 'Hide menu'} aria-expanded={!sidebarHidden}><Menu size={18} /></button><a className="brand-link mobile-only" href="/" aria-label="Task Tracker home"><Brand company={user.company || 'fabriq'} /></a><span className="app-name">Task Tracker</span><div className="topbar-search"><Search size={16} /><input type="search" placeholder="Search tasks, people or notes…" aria-label="Quick search" value={query} onChange={(event) => { const next = event.target.value; setQuery(next); if (page === 'overview' && next && !query) showList(); }} /></div><div className="account-area">{canAdd && <button className="button primary topbar-new" onClick={() => { setPage('overview'); setEditor({ task: null }); }}><Plus size={16} /><span>New Task</span></button>}<span className="access-tag">{admin ? <><SlidersHorizontal size={13} /> Super Admin</> : user.role === 'coordinator' ? <><SlidersHorizontal size={13} /> Admin</> : user.role === 'viewer' ? <><Eye size={13} /> Viewer</> : <><UserRoundCheck size={13} /> Member</>}</span>{data && !display && <NotificationBell notifications={data.notifications} onRead={readNotifications} onOpenTask={(id) => { const task = data.tasks.find((item) => item.id === id); if (task) openTask(task); }} />}<details className="account-menu"><summary><span className="avatar">{initials(user.name)}</span><span className="account-name">{user.name}</span><ChevronDown size={14} /></summary><div className="account-dropdown"><span className="dropdown-email">{user.email}</span><button onClick={onProfile}><UserRoundCheck size={16} />My details</button><button onClick={onPassword}><KeyRound size={16} />Change password</button><button onClick={onLogout}><LogOut size={16} />Sign out</button></div></details></div></div></header>}
    <main className="workspace">{display ? <div className="super-bar display-bar"><nav className="page-tabs" aria-label="Pages"><button className={page === 'overview' ? 'active' : ''} onClick={() => setPage('overview')}>Dashboard</button><button className={page === 'projects' ? 'active' : ''} onClick={() => setPage('projects')}>Projects & Owners</button><button className={page === 'people' ? 'active' : ''} onClick={() => setPage('people')}>People Directory</button></nav><div className="topbar-search"><Search size={16} /><input type="search" placeholder="Search tasks, people or notes…" aria-label="Quick search" value={query} onChange={(event) => { const next = event.target.value; setQuery(next); if (page === 'overview' && next && !query) showList(); }} /></div><span className="display-live"><span className={`sync-dot ${error ? 'offline' : ''}`} />{error ? 'Reconnecting…' : `Live · Updated ${lastSynced?.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) || 'just now'}`}</span><span className="display-actions"><button className="button" onClick={() => setSettings('activity')}><Activity size={15} />Activity Log</button><button className="button" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})}><Maximize2 size={15} />Full Screen</button><button className="button" onClick={onLogout}><LogOut size={15} />Log Out</button></span></div> : superView ? <div className="super-bar"><button className="icon-button sidebar-toggle" onClick={toggleSidebar} aria-label={sidebarHidden ? 'Show menu' : 'Hide menu'} title={sidebarHidden ? 'Show menu' : 'Hide menu'} aria-expanded={!sidebarHidden}><Menu size={18} /></button><nav className="page-tabs" aria-label="Pages"><button className={page === 'overview' ? 'active' : ''} onClick={() => setPage('overview')}>Dashboard</button><button className={page === 'projects' ? 'active' : ''} onClick={() => setPage('projects')}>Projects & Owners</button><button className={page === 'people' ? 'active' : ''} onClick={() => setPage('people')}>People Directory</button></nav><div className="topbar-search"><Search size={16} /><input type="search" placeholder="Search tasks, people or notes…" aria-label="Quick search" value={query} onChange={(event) => { const next = event.target.value; setQuery(next); if (page === 'overview' && next && !query) showList(); }} /></div>{data && !display && <NotificationBell notifications={data.notifications} onRead={readNotifications} onOpenTask={(id) => { const task = data.tasks.find((item) => item.id === id); if (task) openTask(task); }} />}<details className="account-menu"><summary><span className="avatar">{initials(user.name)}</span><span className="account-name">{user.name}</span><ChevronDown size={14} /></summary><div className="account-dropdown"><span className="dropdown-email">{user.email}</span><button onClick={onProfile}><UserRoundCheck size={16} />My details</button><button onClick={onPassword}><KeyRound size={16} />Change password</button><button onClick={onLogout}><LogOut size={16} />Sign out</button></div></details></div> : <nav className="page-tabs" aria-label="Pages"><button className={page === 'overview' ? 'active' : ''} onClick={() => setPage('overview')}>Dashboard</button><button className={page === 'projects' ? 'active' : ''} onClick={() => setPage('projects')}>Projects & Owners</button><button className={page === 'people' ? 'active' : ''} onClick={() => setPage('people')}>People Directory</button></nav>}
      {page === 'projects' && data && <Projects page projects={query.trim() ? projectList.filter((item) => [item.name, ...(item.leads || []).map((lead) => lead.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase())) : projectList} user={user} admin={staff} onCreate={createProject} onLead={leadProject} onRemoveLead={removeLead} onTransfer={transferProject} onAssign={assignLead} onChangeRole={changeLeadRole} owners={data.owners} leadRoles={data.leadRoles || []} onAddLeadRole={addLeadRole} onDeleteLeadRole={deleteLeadRole} canAddProjects={catalogEditor} canAddDepartments={catalogEditor} departments={data.departments} onAddDepartment={addDepartment} onClose={() => setPage('overview')} />}
      {page === 'people' && <People search={query} onSearch={setQuery} onManage={staff ? () => setSettings('users') : null} onOpen={canOverview ? (ownerId) => setPersonView(ownerId) : null} />}
      <div className="overview-page compact" hidden={page !== 'overview'}>{coordinator && <OrgSwitch org={orgLens} onChange={chooseOrgView} />}{(admin || display) && data && <SkyGreeting slim name={display ? 'team' : user.name.split(' ')[0]} sub={display ? 'Here’s where everyone is today.' : ''} />}{(admin || display) && data ? <CompanyBoard name={user.name} tasks={bothLive.filter(inScope)} owners={data.owners} today={data.today} lens={companyLens} onLens={(next) => { setCompanyLens(next); setOwner(''); }} actions={display ? null : <div className="heading-actions"><button className="button" onClick={() => exportFile('csv')} disabled={!data || Boolean(exporting)}><Download size={16} />{exporting === 'csv' ? 'Preparing…' : 'Excel CSV'}</button><button className="button" onClick={() => exportFile('pdf')} disabled={!data || Boolean(exporting)}><FileText size={16} />{exporting === 'pdf' ? 'Preparing…' : 'Download report'}</button></div>} /> : <><SkyGreeting slim heading name={user.name.split(' ')[0]} streak={myStreak} actions={staff && <div className="heading-actions"><button className="button" onClick={() => exportFile('csv')} disabled={!data || Boolean(exporting)}><Download size={16} />{exporting === 'csv' ? 'Preparing…' : 'Excel CSV'}</button><button className="button" onClick={() => exportFile('pdf')} disabled={!data || Boolean(exporting)}><FileText size={16} />{exporting === 'pdf' ? 'Preparing…' : 'Download report'}</button></div>} /></>}{admin && data && !(data.projects || []).length && <section className="setup-card" aria-label="Getting started"><div><h2>Getting started</h2><p>One step before you share the link with everyone.</p></div><ol>
          
          <li className={(data.projects || []).length ? 'done' : ''}><CircleCheck size={18} /><span><strong>Add the projects</strong>Only you can add projects. People choose theirs from this list when they sign up.</span>{!(data.projects || []).length && <button className="button secondary" onClick={() => setPage('projects')}>Add projects</button>}</li>
          <li><CircleCheck size={18} /><span><strong>Share the link</strong>Everyone signs up with their work email, fills in their details and gives each other tasks. This account shows it all.</span></li>
        </ol></section>}
      {error && <div className="connection-error" role="alert"><CircleAlert size={17} /><span>{error}{data && ' Showing the last loaded tasks.'}</span><button className="button small" onClick={() => refresh().catch(() => {})}>Retry</button></div>}
      {!data ? (error ? <div className="empty-state" /> : <div className="skeleton-board" role="status" aria-label="Loading your tasks"><span className="sr-only">Loading your tasks…</span><div className="sk-row">{[0, 1, 2, 3].map((n) => <span key={n} className="sk sk-tile" />)}<span className="sk sk-wide" /></div><div className="sk-row two"><span className="sk sk-card" /><span className="sk sk-card" /></div>{[0, 1, 2, 3, 4].map((n) => <span key={n} className="sk sk-line" />)}</div>) : <>
        {assignee && (myLeadIds.size > 0 || teamIds.size > 0) && <div className="lens-switch" role="group" aria-label="Whose tasks"><button className={lens === 'mine' ? 'selected' : ''} aria-pressed={lens === 'mine'} onClick={() => chooseLens('mine')}><UserRoundCheck size={15} />My Tasks</button>{teamIds.size > 0 && <button className={lens === 'team' ? 'selected' : ''} aria-pressed={lens === 'team'} onClick={() => chooseLens('team')}><UsersRound size={15} />My Team</button>}{myLeadIds.size > 0 && <button className={lens === 'lead' ? 'selected' : ''} aria-pressed={lens === 'lead'} onClick={() => chooseLens('lead')}><Crown size={15} />My Projects</button>}</div>}
        <section className="overview-row" aria-label="This week">
          <div className={`stat-tiles ${superView ? '' : 'member-tiles'}`}>
            {superView ? <>
              <div className="stat-tile clickable" role="button" tabIndex={0} data-tip="Show these tasks" onClick={() => showTiles('overdue')} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); showTiles('overdue'); } }}><span className="stat-icon warn"><CircleAlert size={16} /></span><strong>{summary.overdue}<small>{summary.overdue === 1 ? 'Overdue Task' : 'Overdue Tasks'}</small></strong>{!companyLens && <CompanySplit values={splitBy((task) => task.status !== 'Done' && !task.parkedAt && task.due && task.due < data.today)} />}</div>
              <div className="stat-tile clickable" role="button" tabIndex={0} data-tip="Show these tasks" onClick={() => showTiles('today')} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); showTiles('today'); } }}><span className="stat-icon brand"><CalendarCheck2 size={16} /></span><strong>{dueToday}<small>Due Today</small></strong>{!companyLens && <CompanySplit values={splitBy((task) => task.status !== 'Done' && !task.parkedAt && task.due === data.today)} />}</div>
              <div className="stat-tile"><span className="stat-icon soft"><Clock3 size={16} /></span><strong>{moves}<small>{moves === 1 ? 'Due Date Change' : 'Due Date Changes'}</small></strong>{!companyLens && <CompanySplit values={splitBy(() => true, (tasks) => tasks.reduce((sum, task) => sum + (task.dueChanges || 0), 0))} />}</div>
            </> : <>
              <button type="button" className="stat-tile" data-tip="Show these tasks" onClick={() => showTiles('')}><span className="stat-icon dark"><ListChecks size={16} /></span><strong><CountUp value={open.length} /></strong><span>{lens === 'mine' ? 'My Open Tasks' : 'Open Tasks'}</span></button>
              <button type="button" className={`stat-tile ${attention === 'today' ? 'selected' : ''}`} data-tip="Show these tasks" onClick={() => showTiles('today')}><span className="stat-icon brand"><CalendarCheck2 size={16} /></span><strong><CountUp value={dueToday} /></strong><span>Due Today</span></button>
              <button type="button" className={`stat-tile ${attention === 'overdue' ? 'selected' : ''}`} data-tip="Show these tasks" onClick={() => showTiles('overdue')}><span className="stat-icon warn"><CircleAlert size={16} /></span><strong><CountUp value={summary.overdue} /></strong><span>Overdue</span></button>
              <button type="button" className={`stat-tile ${attention === 'week' ? 'selected' : ''}`} data-tip="Show these tasks" onClick={() => showTiles('week')}><span className="stat-icon soft"><CircleCheck size={16} /></span><strong><CountUp value={weekDone} /></strong><span>Completed This Week</span></button>
            </>}
          </div>
          {superView && agingCard}
          {!superView && <div className="week-card"><div className="week-copy"><h3>{superView ? 'Weekly Task Completion' : lens === 'mine' ? 'My Weekly Activity' : 'Weekly Activity'}</h3><span>{superView ? 'Tasks completed by day' : 'Tasks completed each day.'}</span><div className="week-total"><strong>{weekDone}</strong><small>{weekDone === 1 ? 'Task' : 'Tasks'} Completed This Week</small></div></div>
            <div className="week-bars" role="img" aria-label={`Tasks finished this week: ${week.map((day) => `${day.name} ${day.done}`).join(', ')}`}>{week.map((day) => <div key={day.key} className={`week-bar ${day.future ? 'future' : ''} ${day.today ? 'today' : ''} ${!day.done && !day.future ? 'empty' : ''}`}><span className="bar-track"><span className="bar-fill" style={{ height: day.future ? '100%' : `${Math.max(14, day.done / weekMax * 100)}%` }}>{day.today && day.done > 0 && <em>{day.done}</em>}</span></span><span className="bar-label">{day.label}</span></div>)}</div>
          </div>}
        </section>
        <section className="dashboard" aria-label="Progress summary"><div className="completion-card"><div className="completion-top"><span className="eyebrow">Overall Progress</span><span className="tiny-muted">{[dept ? data.departments.find((item) => item.id === dept)?.name : 'All Departments', project].filter(Boolean).join(' · ')}</span></div><svg className="gauge" viewBox="0 0 120 66" aria-hidden="true"><path className="gauge-bg" d="M10 60 A50 50 0 0 1 110 60" pathLength="100" /><path className="gauge-fill" d="M10 60 A50 50 0 0 1 110 60" pathLength="100" strokeDasharray={`${summary.percent} 100`} /></svg><div className="completion-number"><CountUp value={summary.percent} /><span>%</span><span className="completion-mark"><ArrowUpRight size={24} /></span></div><p>{summary.total && summary.done === summary.total ? `All ${summary.total} ${summary.total === 1 ? 'Task' : 'Tasks'} Completed` : `${summary.done} of ${summary.total} Tasks Completed`}</p>{projectProgress.length > 0 && <div className="company-progress project-progress" aria-label="Progress by project">{projectProgress.map((item) => <div key={item.name} title={`${item.name}: ${item.done} of ${item.total} done`}><span>{item.name}</span><span className="company-progress-track"><span style={{ width: `${item.pct}%` }} /></span><strong>{item.pct}%</strong></div>)}</div>}<div className="progress-track" role="progressbar" aria-label="Tasks completed" aria-valuenow={summary.percent} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${summary.percent}%` }} /></div></div><div className="status-cards">{STATUSES.map((value) => { const Icon = icons[value]; const folder = value === 'Done'; const selected = folder ? view === 'done' : status === value; return <button key={value} className={`status-card ${statusClass(value)} ${selected ? 'selected' : ''}`} aria-pressed={selected} onClick={() => setStatusList(value)}><span className="status-card-top"><Icon size={18} /><span>{statusLabel(value)}</span></span><strong>{summary.counts[value]}</strong><span className="status-card-hint">{selected ? folder ? 'Back to Active' : 'Clear Filter' : 'View Tasks'}<ArrowUpRight size={13} /></span></button>; })}<button className={`status-card bau ${attention === 'bau' ? 'selected' : ''}`} aria-pressed={attention === 'bau'} onClick={() => setStatusList('bau')}><span className="status-card-top"><RefreshCw size={18} /><span>BAU</span></span><strong>{bauToday.due ? <>{bauToday.done}<small>/{bauToday.due}</small></> : bauToday.tasks}</strong><span className="status-card-hint">{attention === 'bau' ? 'Clear Filter' : bauToday.due ? 'Done Today' : 'View Tasks'}<ArrowUpRight size={13} /></span></button></div></section>
        {!superView && agingCard}
        {(summary.overdue > 0 || summary.missingDue > 0 || repeatCount > 0) && <div className="attention-band"><CircleAlert size={16} /><span>Needs Attention</span>{summary.overdue > 0 && <button className={attention === 'overdue' ? 'active' : ''} aria-pressed={attention === 'overdue'} onClick={() => { setAttention(attention === 'overdue' ? '' : 'overdue'); setStatus(''); setView('active'); }}>{summary.overdue} Overdue {summary.overdue === 1 ? 'Task' : 'Tasks'}<ArrowUpRight size={13} /></button>}{summary.missingDue > 0 && <button className={attention === 'missing' ? 'active' : ''} aria-pressed={attention === 'missing'} onClick={() => { setAttention(attention === 'missing' ? '' : 'missing'); setStatus(''); setView('active'); }}>{summary.missingDue} Without a Due Date<ArrowUpRight size={13} /></button>}{repeatCount > 0 && <button className={attention === 'repeat' ? 'active' : ''} aria-pressed={attention === 'repeat'} title="Picked for the day on two or more days, still not done" onClick={() => { setAttention(attention === 'repeat' ? '' : 'repeat'); setStatus(''); setView('active'); }}>{repeatCount} Picked Again, Not Done<ArrowUpRight size={13} /></button>}</div>}
        {user.ownerId && !['lead', 'team'].includes(lens) && <MyDay picks={myPicks} candidates={pickable} today={data.today} pending={pending} onPick={pickToday} onStatus={changeStatus} onOpen={openTask} bau={myBau} onBau={tickBau} />}
        {!display && !['lead', 'team'].includes(lens) && <Requests incoming={incoming} outgoing={outgoing} late={late} owners={data.owners} me={user.ownerId} today={data.today} onAccept={acceptTask} onDecline={declineTask} onResend={resendTask} onWithdraw={withdrawTask} onReask={reask} answersOf={answersOf} onMoveDate={setMoving} onOpen={openTask} />}
        {!['lead', 'team'].includes(lens) && waitingOnMe.length > 0 && <section className="waiting-band" aria-label="Waiting on you"><div className="waiting-band-title"><Hourglass size={16} /><strong>{waitingOnMe.length === 1 ? 'Someone is waiting on you' : `${waitingOnMe.length} people are waiting on you`}</strong></div><ul>{waitingOnMe.map((item) => <li key={item.id}><span className="waiting-who">{item.taskOwner || item.createdBy}</span><span className="waiting-what">needs you for <strong>{item.taskTitle}</strong></span><span className="waiting-why">“{item.reason}”</span></li>)}</ul></section>}
        <section className="task-section" ref={listRef}><div className="section-heading"><div><h2>{inArchive ? 'Archived Tasks' : view === 'done' ? 'Completed Tasks' : view === 'parked' ? 'Parked for Later' : lens === 'mine' ? 'My Tasks' : lens === 'lead' ? 'My Projects' : lens === 'team' ? 'My Team' : superView ? 'All Tasks' : 'Task List'} <span>{scoped.length}</span></h2><p>{inArchive ? 'Kept for the record, out of the way. Restore a task to bring it back.' : view === 'parked' ? 'Not important right now. They keep their status and don’t count towards progress, overdue or aging until brought back.' : view === 'done' ? `Finished and still counted in progress.${canUpdate ? ' Change the status to reopen a task.' : ''}` : superView ? 'Every task across fabrIQ and MEIL Tech Ventures, by person.' : admin ? 'Small steps. A ready workplace.' : lens === 'mine' ? 'Only tasks given to you. Tasks you’ve given others are under Your asks.' : lens === 'team' ? `Tasks of the people who report to you: ${data.owners.filter((item) => teamIds.has(item.id)).map((item) => item.name).join(', ')}.` : lens === 'lead' ? `Everyone’s tasks in ${projectList.filter((item) => myLeadIds.has(item.id)).map((item) => item.name).join(', ')}.` : 'Follow progress across people and projects.'}</p></div><div className="section-actions">{ordered.length > 1 && <button className="button collapse-all" onClick={() => setFolded(allFolded() ? new Set() : new Set(ordered.map(([key]) => foldKey(key))))}>{allFolded() ? <><ChevronsUpDown size={16} />Expand All</> : <><ChevronsDownUp size={16} />Collapse All</>}</button>}{canAdd && view === 'active' && <button className="button primary" onClick={() => setEditor({ task: null })}><Plus size={17} />Add Task</button>}</div></div>
          <div className="list-controls"><div className="folder-tabs" role="group" aria-label="Task folders">{folders.map(({ id, name, Icon, tasks }) => <button key={id} className={view === id ? 'selected' : ''} aria-pressed={view === id} onClick={() => openFolder(id)}><Icon size={15} />{name}<span>{tasks.length}</span></button>)}</div><div className="group-switch" role="group" aria-label="Group tasks by">{wideView && <button className={byPerson ? 'selected' : ''} aria-pressed={byPerson} onClick={() => setGroupBy('person')}><UsersRound size={15} />People</button>}<button className={!byPerson && !byDept ? 'selected' : ''} aria-pressed={!byPerson && !byDept} onClick={() => setGroupBy('project')}><FolderKanban size={15} />Projects</button><button className={byDept ? 'selected' : ''} aria-pressed={byDept} onClick={() => setGroupBy('department')}><Building2 size={15} />Departments</button></div></div><div className="task-toolbar"><div className="search-field"><Search size={17} /><input type="search" placeholder="Search tasks, people or notes…" aria-label="Search tasks" value={query} onChange={(event) => setQuery(event.target.value)} /></div>{wideView && <select className="owner-filter" aria-label="Filter by assignee" value={owner} onChange={(event) => setOwner(event.target.value)}><option value="">Everyone</option><option value="unassigned">Unassigned</option>{data.owners.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select>}<select className="owner-filter dept-filter" aria-label="Filter by department" value={dept} onChange={(event) => { const next = event.target.value; setDept(next); setProject((current) => current && !live.some((task) => task.workstream === current && (!next || task.departmentId === next)) ? '' : current); }}><option value="">All departments</option>{data.departments.filter((item) => !assignee || live.some((task) => task.departmentId === item.id)).map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select><select className="owner-filter project-filter" aria-label="Filter by project" value={project} onChange={(event) => setProject(event.target.value)}><option value="">All projects</option>{projects.map((name) => <option value={name} key={name}>{name}</option>)}</select>{user.ownerId && <button className={`button small myday-filter ${attention === 'myday' ? 'selected' : ''}`} aria-pressed={attention === 'myday'} data-tip="Only the tasks you’ve added to My Day today" onClick={() => { setAttention(attention === 'myday' ? '' : 'myday'); setStatus(''); setView('active'); }}><Sun size={15} /><span>My Day</span></button>}<button className={`icon-button ${refreshing ? 'refreshing' : ''}`} aria-label="Refresh tasks" title="Refresh tasks" disabled={refreshing} onClick={() => refresh().catch(() => {})}><RefreshCw size={17} /></button><button className="button small" onClick={() => setProjectsOpen(true)}><Crown size={15} /><span>{myLeadIds.size ? `Project Owners · you own ${myLeadIds.size}` : 'Project Owners'}</span></button>{admin && <button className="button small" onClick={() => setSettings('catalog')}><SlidersHorizontal size={15} /><span>Departments & People</span></button>}</div>
          {filters && <div className="active-filters"><span>Showing {shown.length} of {scoped.length} tasks{status && ` · ${status}`}{ageBand && ` · open ${ageBand}`}{dept && ` · ${data.departments.find((item) => item.id === dept)?.name || ''}`}{project && ` · ${project}`}{attention && ` · ${{ overdue: 'Overdue', today: 'Due today', week: 'Completed this week', myday: 'In my day', repeat: 'Picked again, not done', bau: 'BAU' }[attention] || 'Missing due date'}`}</span><button onClick={clearFilters}><X size={13} />Clear filters</button></div>}
          <div className={`task-groups ${byPerson ? 'by-person' : ''}`}>{ordered.map(([key, tasks]) => { const count = progress.get(key); const place = ordered.findIndex(([item]) => item === key); const lastPerson = ordered.filter(([item]) => item !== 'unassigned').length - 1; return byPerson ? <section className={`person-group ${folded.has(key) ? 'folded' : ''} ${tasks.length > 4 ? 'capped' : ''}`} key={key}>{display && key !== 'unassigned' && <div className="present-order" role="group" aria-label={`Presenting order for ${ownerName(key)}`}><button className="icon-button" data-tip="Move up" aria-label={`Move ${ownerName(key)} up`} disabled={place === 0} onClick={() => movePerson(key, -1)}><ArrowUp size={15} /></button><button className="icon-button" data-tip="Move down" aria-label={`Move ${ownerName(key)} down`} disabled={place >= lastPerson} onClick={() => movePerson(key, 1)}><ArrowDown size={15} /></button></div>}<PersonHeading peek={key === 'unassigned' || !canOverview ? null : peekOf(key)} folded={folded.has(key)} onFold={() => fold(key)} onOpen={key === 'unassigned' || !canOverview ? null : () => setPersonView(key)} name={ownerName(key)} unassigned={key === 'unassigned'} count={count} waitingOnThem={waitingOnPerson.get(key) || 0} today={data.today} planned={(data.todayPicks || []).filter((item) => item.ownerId === key).map((item) => data.tasks.find((task) => task.id === item.taskId)).filter(Boolean)} /><div className="task-list">{arrange(tasks).map(({ task, sub }) => rowFor(task, sub))}</div></section>
            : <section className={`workstream ${folded.has(foldKey(key)) ? 'folded' : ''}`} key={key}><div className="workstream-heading"><h3>{key}</h3>{!byDept && (leadsOf.get(key) || []).length > 0 && <span className="project-led-by"><Crown size={12} />{leadsOf.get(key).map((lead) => lead.ownerId === user.ownerId ? 'You' : lead.name).join(', ')}</span>}<span>{count.done} of {count.total} Completed</span><span className="heading-line" /><button className="person-fold icon-button" aria-expanded={!folded.has(foldKey(key))} aria-label={folded.has(foldKey(key)) ? `Show ${key} tasks` : `Hide ${key} tasks`} title={folded.has(foldKey(key)) ? 'Show tasks' : 'Hide tasks'} onClick={() => fold(foldKey(key))}>{folded.has(foldKey(key)) ? <ChevronDown size={17} /> : <ChevronUp size={17} />}</button></div><div className="task-list">{arrange(tasks).map(({ task, sub }) => rowFor(task, sub, null, false))}</div></section>; })}{!shown.length && <div className={`empty-state ${allDone ? 'all-done' : ''}`}><EmptyArt kind={allDone ? 'done' : filters ? 'search' : 'fresh'} /><h3>{emptyTitle}</h3><p>{emptyText}</p>{filters ? <button className="button" onClick={clearFilters}>Clear filters</button> : allDone ? <button className="button" onClick={() => openFolder('done')}><CircleCheck size={16} />View done tasks</button> : canAdd && view === 'active' && <button className="button primary" onClick={() => setEditor({ task: null })}><Plus size={16} />Add task</button>}</div>}</div>
        </section><footer className="workspace-footer"><span><span className={`sync-dot ${error ? 'offline' : ''}`} />{error ? 'Connection needs attention' : `Shared workspace · Updated ${lastSynced?.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) || 'just now'}`}<span className="footer-refresh"> · Refreshes every minute while open</span></span>{staff && <div><button onClick={() => setSettings('users')}><UsersRound size={14} />Manage access</button><button onClick={() => setSettings('activity')}><Activity size={14} />Activity log</button></div>}</footer>
      </>}
      </div>
    </main>
    </div>
    </div>
    {editor && data && <TaskEditor key={editor.task?.id || 'new'} task={editor.task} departments={data.departments} owners={data.owners} projects={projectList.map((item) => item.name).sort((a, b) => a.localeCompare(b))} ledProjects={projectList.filter((item) => myLeadIds.has(item.id)).map((item) => item.name).sort((a, b) => a.localeCompare(b))} mode={editorMode(editor.task)} me={user.ownerId} ownerLocked={data.superAdminTasks === false && admin} defaultDepartment={dept} onSave={save} subtasks={editor.task ? subsOf.get(editor.task.id) || [] : []} onAddSubtasks={addSubtasks} onClose={() => setEditor(null)} onReload={async (id) => (await refresh(true)).tasks.find((task) => task.id === id)} />}
    {subtaskFor && data && <TaskEditor key={`sub-${subtaskFor.id}`} task={null} parent={data.tasks.find((task) => task.id === subtaskFor.id) || subtaskFor} departments={data.departments} owners={data.owners} projects={projectList.map((item) => item.name).sort((a, b) => a.localeCompare(b))} ledProjects={projectList.filter((item) => myLeadIds.has(item.id)).map((item) => item.name).sort((a, b) => a.localeCompare(b))} mode={editorMode(null)} me={user.ownerId} defaultDepartment={subtaskFor.departmentId} onSave={save} onClose={() => setSubtaskFor(null)} />}
    {statusList && data && <Modal wide size="po-modal status-modal" title={`${statusList === 'bau' ? 'BAU' : statusLabel(statusList)} · ${statusTasks(statusList).length}`} subtitle={statusList === 'bau' ? 'Daily tasks, ticked off one day at a time.' : `${lens === 'mine' ? 'Your' : 'All'} ${statusLabel(statusList).toLowerCase()} tasks in this view.`} onClose={() => setStatusList('')}>
      {statusTasks(statusList).length ? <div className="task-list status-modal-list">{statusTasks(statusList).map((task) => rowFor(task, false, (item) => { setStatusList(''); openTask(item); }, false))}</div> : <p className="muted">Nothing here right now.</p>}
      <div className="form-actions"><button className="button" onClick={() => setStatusList('')}>Close</button>{statusTasks(statusList).length > 0 && <button className="button primary" onClick={() => showInList(statusList)}><ListChecks size={15} />Show in the task list</button>}</div>
    </Modal>}
    {personView && data && canOverview && <PersonOverview renderTask={(task) => rowFor(task, false, (item) => { setPersonView(''); setPage('overview'); openTask(item); })} synced={lastSynced} ownerId={personView} data={data} projects={projectList} me={user.ownerId} onClose={() => setPersonView('')} onOpenTask={(task) => { setPersonView(''); setPage('overview'); openTask(task); }} onShowTasks={() => { setPage('overview'); setGroupBy('person'); setOwner(personView); setView('active'); setPersonView(''); }} />}
    {updating && data && <UpdateTask key={updating.id} task={data.tasks.find((task) => task.id === updating.id) || updating} onSave={save} onClose={() => setUpdating(null)} onReload={async (id) => (await refresh(true)).tasks.find((task) => task.id === id)} />}
    {details && (() => { const task = data?.tasks.find((item) => item.id === details.id) || details; return <TaskDetails task={task} onRestore={canManage(task) && task.archivedAt ? async () => { await setArchived(task, false); setDetails(null); } : undefined} onClose={() => setDetails(null)}><DueHistory history={dueHistory(task.id)} /></TaskDetails>; })()}
    {moving && data && (() => { const found = data.tasks.find((item) => item.id === moving.id) || moving; const share = myShare(found); const task = share && !share.owner && !canManage(found) ? { ...found, due: share.due, dueTime: share.dueTime } : found; return <MoveDate task={task} history={dueHistory(task.id)} onSave={moveDate} onClose={() => setMoving(null)} />; })()}
    {steppingOut && <StepOut task={steppingOut} onSave={stepOut} onClose={() => setSteppingOut(null)} />}
    {waiting && data && (() => { const task = data.tasks.find((item) => item.id === waiting.id) || waiting; return <Dependencies task={task} dependencies={depsByTask.get(task.id) || []} owners={data.owners} canEdit={canEditDeps(task)} onAdd={addDependency} onResolve={resolveDependency} onClose={() => setWaiting(null)} />; })()}
    {projectsOpen && data && <Projects projects={projectList} user={user} admin={staff} onCreate={createProject} onLead={leadProject} onRemoveLead={removeLead} onTransfer={transferProject} onAssign={assignLead} onChangeRole={changeLeadRole} owners={data.owners} leadRoles={data.leadRoles || []} canAddProjects={catalogEditor} onClose={() => setProjectsOpen(false)} />}
    {deleting && <DeleteTask task={deleting} onDelete={remove} onClose={() => setDeleting(null)} />}
    {settings && data && <Settings initialTab={settings} user={user} data={data} onRefresh={() => refresh(true)} onClose={() => setSettings('')} onToast={setToast} />}
    {celebration > 0 && <div className="confetti" key={celebration} aria-hidden="true">{confetti.map((piece, index) => <span key={index} style={piece} />)}</div>}
    {toast && <div className="toast" role="status">{toast}<button aria-label="Dismiss notification" onClick={() => setToast('')}><X size={16} /></button></div>}
  </>;
}

// One person's heading: their name, how far along they are, what is late, what is next and their projects.
function PersonHeading({ peek, name, unassigned, count, waitingOnThem, today, planned = [], folded = false, onFold, onOpen }) {
  const percent = count.total ? Math.round(count.done / count.total * 100) : 0;
  const projects = [...count.projects].filter(Boolean);
  return <div className="person-heading">
    <span className={`person-avatar ${unassigned ? 'empty' : ''}`}>{unassigned ? '–' : initials(name)}</span>
    <div className="person-name"><h3>{onOpen ? <span className="person-peek"><button className="person-open" onClick={onOpen} title={`Open ${name}’s overview`} aria-label={`Open ${name}’s overview`}>{name}</button>{peek && <span className="peek-card" aria-hidden="true"><span className="peek-head"><span className="person-avatar">{initials(name)}</span><span><strong>{name}</strong><small>{peek.company}</small></span></span><span className="peek-stats"><span><b>{peek.open}</b>Open</span><span className={peek.overdue ? 'bad' : ''}><b>{peek.overdue}</b>Overdue</span><span><b>{peek.dueToday}</b>Due today</span><span><b>{peek.percent}%</b>Done</span></span>{peek.streak.count > 1 ? <StreakChip streak={peek.streak} /> : <small className="peek-hint">Click for the full overview</small>}</span>}</span> : name}{onOpen && <button className="overview-chip" onClick={onOpen} aria-label={`Overview of ${name}`} title={`See ${name}’s overview`}><Gauge size={12} />Overview</button>}</h3><span className="person-projects" title={projects.join(', ')}>{projects.length ? <>{projects.length} {projects.length === 1 ? 'project' : 'projects'} · {projects.slice(0, 3).join(', ')}{projects.length > 3 ? ` +${projects.length - 3}` : ''}</> : 'No project'}</span></div>
    <div className="person-stats">
      {planned.length > 0 && <span className="person-stat today" title={`Picked for today: ${planned.map((task) => task.title).join(', ')}`}><Sun size={12} />Today · {planned.filter((task) => task.status === 'Done').length}/{planned.length}</span>}
      {count.overdue > 0 && <span className="person-stat overdue">{count.overdue} overdue</span>}
      {count.waiting > 0 && <span className="person-stat waiting" title="Open tasks of theirs that are waiting on someone">Waiting on others · {count.waiting}</span>}
      {waitingOnThem > 0 && <span className="person-stat blocking" title="Other people's tasks waiting on them">{waitingOnThem} waiting on {unassigned ? 'them' : name.split(' ')[0]}</span>}
      {count.next && <span className="person-stat">Next due {count.next === today ? 'today' : formatDate(count.next)}</span>}
      <span className="person-stat">{count.done} of {count.total} Completed</span>
    </div>
    {onFold && <button className="person-fold icon-button" aria-expanded={!folded} aria-label={folded ? `Show ${name}’s tasks` : `Hide ${name}’s tasks`} title={folded ? 'Show tasks' : 'Hide tasks'} onClick={onFold}>{folded ? <ChevronDown size={17} /> : <ChevronUp size={17} />}</button>}
    <div className="person-progress" role="progressbar" aria-label={`${name}: tasks completed`} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${percent}%` }} /></div>
  </div>;
}

// The working day (Mon–Fri) before a YYYY-MM-DD day.
function workdayBefore(day) { const date = new Date(`${day}T00:00:00Z`); do date.setUTCDate(date.getUTCDate() - 1); while ([0, 6].includes(date.getUTCDay())); return date.toISOString().slice(0, 10); }

function TaskRow({ bauDone = false, canBau = false, bauPending = false, onBau, task, sub = false, subCount = { total: 0, done: 0 }, canAddSub = false, onAddSub, byPerson, timeline = false, admin, canDelete, canUpdate, canMove, onMove, canStepOut = false, onStepOut, picked, canPick, pickPending, onPick, today, pending, onStatus, onOpen, onArchive, onDelete, canPark = false, onPark, deps, canEditDeps, onDeps }) {
  const waitingOn = deps.filter((item) => !item.resolvedAt);
  const archived = Boolean(task.archivedAt);
  const editable = canUpdate && !archived;
  const parkedNow = Boolean(task.parkedAt) && task.status !== 'Done';
  const open = !archived && !parkedNow && task.status !== 'Done';
  const overdue = open && task.due && task.due < today;
  const age = ageOf(task, today);
  const ageClass = age === null ? '' : AGE_BUCKETS.find(([, low, high]) => age >= low && age <= high)[3];
  const span = timeSpan(task, today);
  const dueSoon = open && task.due && task.due >= today && (Date.parse(task.due) - Date.parse(today)) / 86400000 <= 3;
  const subsOpen = subCount.total - subCount.done;
  return <article className={`task-row ${task.status === 'Done' ? 'is-done' : ''} ${admin ? 'with-archive' : ''} ${timeline ? 'with-timeline' : ''} ${sub ? 'subtask-row' : ''}`}><div className="task-copy"><button className="task-title" onClick={onOpen}>{sub && <CornerDownRight size={14} className="subtask-mark" aria-label="Subtask" />}{task.title}</button><div className="task-meta">{task.parentId && !sub && <span className="parent-badge" title={`Subtask of ${task.parentTitle}`}><CornerDownRight size={11} />Part of {task.parentTitle}</span>}{subCount.total > 0 && <span className={`subtask-count ${subsOpen ? '' : 'all-done'}`} title={subsOpen ? `${subsOpen} of ${subCount.total} subtasks still open. The task is done when all of them are.` : 'Every subtask is done.'}><ListChecks size={11} />{subCount.done}/{subCount.total} subtasks</span>}<span className={`dept-badge ${deptClass(task.department)}`}>{task.department}</span><span className={`priority ${task.priority.toLowerCase()}`}>{task.priority === 'High' && <span>↑</span>}{task.priority} priority</span>{age !== null && age > 0 && !parkedNow && <span className={`age-pill ${ageClass}`} title={`Open for ${age} ${age === 1 ? 'day' : 'days'} since ${task.assigned ? 'it started' : 'it was added'}`}>{age}d old</span>}{task.partners?.length > 0 && <span className="shared-badge" title={`Shared: ${[task.owner, ...task.partners.map((p) => p.name)].filter(Boolean).join(', ')}`}><UsersRound size={11} />{[task.owner, ...task.partners.map((p) => p.name)].filter(Boolean).map((name) => name.split(' ')[0]).join(' & ')}</span>}{parkedNow && <span className="parked-badge" title={`Parked for later${task.parkedBy ? ` by ${task.parkedBy}` : ''}`}><CirclePause size={11} />Parked</span>}{picked && <span className="today-badge" title={`${task.owner || 'They'} picked this for today`}><Sun size={11} />Today</span>}{pickedAgain(task) && <span className={`repeat-badge ${task.pickRun >= 3 ? 'hot' : ''}`} data-tip={`Picked ${task.pickRun} working days in a row, still not done${task.due ? ` · due ${formatDate(task.due)}` : ''}`}><RefreshCw size={11} />Picked {task.pickRun} days in a row</span>}{isBau(task) && (canBau ? <button className={`bau-badge bau-row-tick ${bauDone ? 'done' : ''}`} role="checkbox" aria-checked={bauDone} aria-label={`${task.title}: done for today`} disabled={bauPending} onClick={() => onBau(!bauDone)}>{bauDone ? <CircleCheck size={12} /> : <RefreshCw size={11} />}BAU · {bauDone ? 'Done today' : 'Tick off for today'}</button> : <span className={`bau-badge ${bauDone ? 'done' : ''}`} title="BAU: comes back every day to tick off"><RefreshCw size={11} />BAU · {bauDone ? 'Done today' : bauOn(task.repeat, today) && task.status !== 'Done' ? 'Not done today' : repeatLabel(task.repeat)}</span>)}{task.acceptance === 'pending' && task.ownerId && <span className="acceptance-badge pending" title={`${task.assignedBy || 'Someone'} gave this to ${task.owner}; waiting for them to accept`}>Awaiting {task.owner.split(' ')[0]}</span>}{task.acceptance === 'declined' && <span className="acceptance-badge declined" title={task.declineReason ? `Reason: ${task.declineReason}` : ''}>Declined by {task.owner.split(' ')[0]}{task.declineReason && <em className="badge-reason">: {task.declineReason}</em>}</span>}{(task.partners || []).filter((p) => p.acceptance !== 'accepted').map((p) => <span key={p.ownerId} className={`acceptance-badge ${p.acceptance}`} title={p.acceptance === 'declined' ? `Reason: ${p.declineReason}` : `Waiting for ${p.name} to accept`}>{p.acceptance === 'declined' ? <>Declined by {p.name.split(' ')[0]}{p.declineReason && <em className="badge-reason">: {p.declineReason}</em>}</> : `Awaiting ${p.name.split(' ')[0]}`}</span>)}{task.notes && <span className="notes-preview" title={task.notes}>{task.notes}</span>}</div></div>{byPerson ? <div className="task-project" title={`Project: ${task.workstream || 'none'}${task.assignedBy ? ` · given by ${task.assignedBy}` : ''}`}><FolderKanban size={14} /><span className={task.workstream ? '' : 'no-project'}>{task.workstream || 'No project'}</span></div> : <div className="task-owner" title={task.owner ? `Assigned to ${task.owner}${task.assignedBy ? ` by ${task.assignedBy}` : ''}` : 'Not assigned yet'}><span className="owner-avatar">{task.owner ? initials(task.owner) : '–'}</span><span>{task.owner || 'Unassigned'}</span></div>}{timeline ? <TimeSpan task={task} span={span} overdue={overdue} archived={archived} /> : <div className={`task-due ${overdue ? 'overdue' : dueSoon ? 'soon' : ''}`}><span>{task.due ? formatDue(task.due, task.dueTime) : isBau(task) ? `Repeats ${repeatLabel(task.repeat)}` : 'No due date'}</span>{archived ? <small>Archived {formatDateTime(task.archivedAt)}</small> : task.status === 'Done' && task.completedAt ? <small title={`Marked Completed ${formatDateTime(task.completedAt)}`}>Completed {formatDate(task.completedAt.slice(0, 10))}</small> : overdue ? (canMove ? <button className="due-move-link" onClick={onMove}>Overdue · move date</button> : <small>Overdue</small>) : task.dueChanges > 0 ? <small title="Times the committed date has moved">Moved {task.dueChanges}×</small> : dueSoon ? <small>{task.due === today ? 'Due today' : 'Due soon'}</small> : task.assigned ? <small>Started {formatDate(task.assigned)}</small> : <small>Due date</small>}</div>}{editable ? <select className={`status-select ${statusClass(task.status)}`} title={task.status} value={task.status} aria-label={`Status for ${task.title}`} disabled={pending} onChange={(event) => onStatus(event.target.value)}>{STATUSES.map((status) => <option key={status} value={status} disabled={status === 'Done' && subsOpen > 0 && task.status !== 'Done'}>{statusLabel(status)}{status === 'Done' && subsOpen > 0 && task.status !== 'Done' ? ' (finish subtasks first)' : ''}</option>)}</select> : <span className={`status-label ${statusClass(task.status)}`} title={task.status}>{statusLabel(task.status)}</span>}<div className="task-deps">{waitingOn.length ? <button className="dependency-chip" onClick={onDeps} title={waitingOn.map((item) => `${item.waitingOn}: ${item.reason}`).join('\n')} aria-label={`Waiting on ${waitingOn.map((item) => item.waitingOn).join(', ')} for ${task.title}`}><Hourglass size={13} /><span>{waitingOn[0].waitingOn}</span>{waitingOn.length > 1 && <em>+{waitingOn.length - 1}</em>}</button> : canEditDeps && !task.archivedAt && task.status !== 'Done' ? <button className="dependency-add" onClick={onDeps} aria-label={`Add who ${task.title} is waiting on`}><Plus size={13} />Waiting on</button> : deps.length ? <button className="dependency-none" onClick={onDeps} aria-label={`Dependency history for ${task.title}`}>Resolved</button> : <span className="dependency-none">—</span>}</div><div className="task-actions">{canAddSub && <button className="icon-button add-subtask" onClick={onAddSub} aria-label={`Add a subtask to ${task.title}`} data-tip="Add a subtask"><ListPlus size={15} /></button>}{canMove && !overdue && <button className="icon-button move-date" onClick={onMove} aria-label={`Change the date of ${task.title}`} data-tip="Change the date"><CalendarClock size={15} /></button>}{canStepOut && <button className="icon-button step-out" onClick={onStepOut} aria-label={`Step out of ${task.title}`} data-tip="Step out of this task"><LogOut size={15} /></button>}{canPark && !archived && task.status !== 'Done' && <button className={`icon-button park-action ${parkedNow ? 'on' : ''}`} onClick={onPark} disabled={pending} aria-label={parkedNow ? `Bring back ${task.title}` : `Park ${task.title} for later`} data-tip={parkedNow ? 'Bring back to Active' : 'Park for later'}>{parkedNow ? <CirclePlay size={15} /> : <CirclePause size={15} />}</button>}{canPick && <button className={`icon-button pick-today ${picked ? 'on' : ''}`} onClick={() => onPick(!picked)} disabled={pickPending} aria-pressed={picked} aria-label={picked ? `Unpick ${task.title} for today` : `Pick ${task.title} for today`} data-tip={picked ? 'Today’s task · click to remove' : 'Today’s task · add to my day'}><Sun size={15} /></button>}<button className="icon-button" onClick={onOpen} aria-label={`${archived ? 'View' : admin ? 'Edit' : canUpdate ? 'Update' : 'View'} ${task.title}`} data-tip={archived ? 'View details' : admin ? 'Edit task' : canUpdate ? 'Update task' : 'View details'}>{editable ? <Pencil size={15} /> : <Eye size={16} />}</button>{admin && <button className="icon-button" onClick={onArchive} disabled={pending} aria-label={`${archived ? 'Restore' : 'Archive'} ${task.title}`} data-tip={archived ? 'Restore task' : 'Archive task'}>{archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}</button>}{canDelete && <button className="icon-button delete-action" onClick={onDelete} aria-label={`Delete ${task.title}`} data-tip="Delete task"><Trash2 size={15} /></button>}</div></article>;
}

// Where a task is between its start and due date: Super Admin's view of time used.
// The Super Admin's hero: fabrIQ on one side of the diagonal, MTV on the other, each with its own live numbers.
// Clicking a side shows only that company (and the page takes its colours); clicking it again shows both.
function CompanyBoard({ name, tasks, owners, today, lens, onLens, actions, member = false, stats }) {
  const ownerCompany = new Map(owners.map((owner) => [owner.id, owner.company || '']));
  const sides = [
    { id: 'fabriq', label: 'fabrIQ', logo: <span className="board-logo"><img src="/brand/fabriq-wordmark-white.svg" alt="fabrIQ" /><small>An Analog &amp; MEIL JV</small></span> },
    { id: 'mtv', label: 'MEIL Tech Ventures', logo: <span className="board-logo mtv"><img src="/brand/mtv-symbol-colour.png" alt="" /><b>MEIL Tech Ventures</b></span> },
  ].map((side) => {
    if (stats?.[side.id]) return { ...side, ...stats[side.id] };
    const mine = tasks.filter((task) => ownerCompany.get(task.ownerId) === side.id);
    const counted = mine.filter((task) => !task.parkedAt || task.status === 'Done');
    const done = counted.filter((task) => task.status === 'Done').length;
    return { ...side, people: owners.filter((owner) => owner.company === side.id).length, open: counted.length - done,
      percent: counted.length ? Math.round(done / counted.length * 100) : 0,
      overdue: counted.filter((task) => task.status !== 'Done' && task.due && task.due < today).length };
  });
  return <section className={`company-board ${lens ? `focus-${lens}` : ''}`} aria-label="fabrIQ and MEIL Tech Ventures">
    <div className="board-top"><div>{member ? <h2 className="board-title">fabrIQ &amp; MTV</h2> : <h1>Workspace Overview</h1>}<p className="greeting-sub">{member ? 'How both companies are doing. Your own numbers are below.' : lens ? `Showing ${lens === 'fabriq' ? 'fabrIQ' : 'MEIL Tech Ventures'} only. Select it again to see both.` : 'A consolidated view of projects, team activity and execution progress.'}</p></div>{actions}</div>
    <div className="board-halves">{sides.map((side) => { const Half = member ? 'div' : 'button'; return <Half key={side.id} className={`board-half ${side.id} ${lens === side.id ? 'selected' : ''} ${member ? 'static' : ''}`} {...(member ? { role: 'group', 'aria-label': side.label } : { 'aria-pressed': lens === side.id, 'aria-label': lens === side.id ? 'Show both companies' : `Show ${side.label} only`, onClick: () => onLens(lens === side.id ? '' : side.id) })}>
      {side.logo}
      <span className="board-stats"><span><strong>{side.people}</strong>Team Members</span><span><strong>{side.open}</strong>Open Tasks</span><span><strong>{side.overdue}</strong>Overdue Tasks</span></span>
      <span className="board-progress"><span className="board-progress-track"><span style={{ width: `${side.percent}%` }} /></span><strong>{side.percent}%</strong> Completed</span>
    </Half>; })}</div>
  </section>;
}

// A small two-colour bar: how much of a number is fabrIQ's and how much MTV's.
function CompanySplit({ values: [fabriq, mtv] }) {
  const total = fabriq + mtv;
  if (!total) return null;
  return <span className="company-split" title={`fabrIQ ${fabriq} · MTV ${mtv}`}><span className="company-split-bar">{total > 0 ? <><span className="fabriq" style={{ flexGrow: fabriq }} /><span className="mtv" style={{ flexGrow: mtv }} /></> : <span className="none" />}</span><span className="company-split-legend"><i className="fabriq" />fabrIQ {fabriq}<i className="mtv" />MTV {mtv}</span></span>;
}

function timeSpan(task, today) {
  const startDay = task.assigned || (task.createdAt || '').slice(0, 10);
  if (!startDay || !task.due) return { startDay, percent: null };
  const start = new Date(`${startDay}T00:00:00`).getTime();
  const end = new Date(`${task.due}T${task.dueTime || '23:59'}:00`).getTime();
  const now = Math.max(Date.now(), new Date(`${today}T00:00:00`).getTime());
  const percent = end <= start ? 100 : Math.min(100, Math.max(0, Math.round((now - start) / (end - start) * 100)));
  return { startDay, percent, days: Math.max(1, Math.round((end - start) / 86400000)) };
}
const shortDate = (date) => date ? new Date(`${date}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '—';
function TimeSpan({ task, span, overdue, archived }) {
  const done = task.status === 'Done';
  const label = archived ? 'Archived' : done ? 'Done' : span.percent === null ? (task.due ? 'No start date' : 'No due date') : overdue ? 'Past due date' : `${span.percent}% of ${span.days} ${span.days === 1 ? 'day' : 'days'} used`;
  return <div className={`task-span ${overdue ? 'overdue' : ''} ${done ? 'done' : ''}`} title={`Start ${shortDate(span.startDay)} · Due ${task.due ? formatDue(task.due, task.dueTime) : 'not set'}`}>
    <span className="span-dates"><span>{shortDate(span.startDay)}</span><span aria-hidden="true">→</span><span>{task.due ? shortDate(task.due) : 'No due'}</span></span>
    <span className="span-track" role="progressbar" aria-label={`Time used for ${task.title}`} aria-valuenow={done ? 100 : span.percent ?? 0} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${done ? 100 : span.percent ?? 0}%` }} /></span>
    <small>{label}</small>
  </div>;
}

// Admins: their own tasks, or everything across both companies the way a Super Admin sees it.
function OrgSwitch({ org, onChange }) {
  return <div className="org-switch" role="group" aria-label="Whose work to show"><button className={!org ? 'selected' : ''} aria-pressed={!org} onClick={() => onChange(false)}><UserRoundCheck size={14} />My View</button><button className={org ? 'selected' : ''} aria-pressed={org} onClick={() => onChange(true)}><Globe2 size={14} />Organisation View</button></div>;
}

const isoDay = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
// One person's overview, like the company one: how their work is going, how often they finish on time,
// their task ageing, what they own and their latest tasks.
export function PersonOverview({ renderTask,  ownerId, data, projects, me, synced, onShowTasks, onOpenTask, onClose }) {
  const person = data.owners.find((item) => item.id === ownerId);
  const allTheirs = data.tasks.filter((task) => !task.archivedAt && onTask(task, ownerId));
  const tasks = allTheirs.filter((task) => !task.repeat);
  const bauList = allTheirs.filter((task) => task.repeat && task.status !== 'Done' && !task.parkedAt && (task.ownerId === ownerId ? task.acceptance === 'accepted' : (task.partners || []).some((p) => p.ownerId === ownerId && p.acceptance === 'accepted'))).map((task) => { const days = bauDays(task, ownerId, data.bauLog, data.today); return { task, days, rate: bauRate(days), todayDue: days[0]?.today, todayDone: days[0]?.today && days[0].done }; });
  const today = data.today;
  const working = tasks.filter((task) => !task.parkedAt || task.status === 'Done');
  const open = working.filter((task) => task.status !== 'Done');
  const done = working.filter((task) => task.status === 'Done');
  const percent = working.length ? Math.round(done.length / working.length * 100) : 0;
  const overdue = open.filter((task) => task.due && task.due < today);
  const dueToday = open.filter((task) => task.due === today).length;
  const blocked = open.filter((task) => task.status === 'Blocked' || task.status === WAITING).length;
  // On time: finished tasks that had a due date, done on or before it (the day it was last updated as Done).
  const dated = done.filter((task) => task.due);
  const onTime = dated.filter((task) => (task.updatedAt || '').slice(0, 10) <= task.due).length;
  const onTimeRate = dated.length ? Math.round(onTime / dated.length * 100) : null;
  const [y, m, d] = today.split('-').map(Number);
  const mondayDate = new Date(y, m - 1, d - (new Date(y, m - 1, d).getDay() + 6) % 7);
  // Their week, like the Weekly Activity card on their own dashboard.
  const week = [...Array(7)].map((_, index) => {
    const key = isoDay(new Date(mondayDate.getFullYear(), mondayDate.getMonth(), mondayDate.getDate() + index));
    return { key, label: ['M', 'T', 'W', 'T', 'F', 'S', 'S'][index], future: key > today, today: key === today, done: done.filter((task) => (task.updatedAt || '').slice(0, 10) === key).length };
  });
  const weekDone = week.reduce((sum, day) => sum + day.done, 0);
  const weekMax = Math.max(1, ...week.map((day) => day.done));
  const aged = open.filter((task) => !task.parkedAt).map((task) => ageOf(task, today)).filter((age) => age !== null);
  const average = aged.length ? Math.round(aged.reduce((a, b) => a + b, 0) / aged.length) : 0;
  const given = data.tasks.filter((task) => !task.archivedAt && task.ownerId && task.ownerId !== ownerId && task.assignedBy && task.assignedBy === person?.name).length;
  const leads = projects.flatMap((project) => project.leads.filter((lead) => lead.ownerId === ownerId).map((lead) => ({ project: project.name, role: lead.role || 'Owner' })));
  const member = projects.filter((project) => project.members?.some((item) => item.ownerId === ownerId) && !leads.some((lead) => lead.project === project.name)).map((project) => project.name);
  // Every task of theirs: the ones they picked yesterday first, then today's picks, then open by due date, then done.
  const pickedOn = (list) => new Map((list || []).filter((item) => item.ownerId === ownerId).map((item, index) => [item.taskId, index]));
  const yesterdayPicked = pickedOn(data.yesterdayPicks);
  const todayPicked = pickedOn(data.todayPicks);
  const rank = (task) => yesterdayPicked.has(task.id) ? 0 : todayPicked.has(task.id) ? 1 : task.status !== 'Done' ? 2 : 3;
  const order = (task) => yesterdayPicked.get(task.id) ?? todayPicked.get(task.id) ?? 0;
  const latest = [...tasks].sort((a, b) => (pickedAgain(b) ? b.pickRun : 0) - (pickedAgain(a) ? a.pickRun : 0) || rank(a) - rank(b) || order(a) - order(b) || (rank(a) === 3 ? (b.updatedAt || '').localeCompare(a.updatedAt || '') : (a.due || '9999').localeCompare(b.due || '9999')) || a.title.localeCompare(b.title));
  const name = person?.name || 'Unknown';
  const companyName = person?.company === 'mtv' ? 'MEIL Tech Ventures' : person?.company === 'fabriq' ? 'fabrIQ' : '';
  const repeats = open.filter(pickedAgain).sort((a, b) => b.pickRun - a.pickRun);
  const streak = streakOf(done, today);
  const statusCounts = STATUSES.map((value) => [value, working.filter((task) => task.status === value).length]);
  return <Modal wide size="po-modal" title={ownerId === me ? `${name} (you)` : name} subtitle={`${companyName}${tasks.length ? ` · ${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'}` : ''}`} onClose={onClose}>
    <div className="person-overview po-dash">{streak.count > 1 && <div className="po-streak"><StreakChip streak={streak} /></div>}
      {repeats.length > 0 && <section className="po-card po-repeats" aria-label="Picked again, not done"><h3><RefreshCw size={15} />Picked Again, Not Done</h3><p className="muted">Picked on working days in a row (Saturday and Sunday don’t count) and still open, so these keep getting put off.</p><ul>{repeats.map((task) => <li key={task.id}><button className="link-button" onClick={() => onOpenTask(task)}>{task.title}</button><span className={`repeat-badge ${task.pickRun >= 3 ? 'hot' : ''}`}>Picked {task.pickRun} days in a row</span><small>{[task.lastPicked ? `Last picked ${formatDate(task.lastPicked)}` : '', task.due ? `due ${formatDate(task.due)}${task.due < today ? ' (passed)' : ''}` : ''].filter(Boolean).join(' · ')}</small></li>)}</ul></section>}
      <div className="po-row">
        <div className="stat-tiles">
          <div className="stat-tile"><span className="stat-icon dark"><ListChecks size={16} /></span><strong><CountUp value={open.length} /></strong><span>Open Tasks</span></div>
          <div className="stat-tile"><span className="stat-icon brand"><CalendarCheck2 size={16} /></span><strong><CountUp value={dueToday} /></strong><span>Due Today</span></div>
          <div className="stat-tile"><span className="stat-icon warn"><CircleAlert size={16} /></span><strong><CountUp value={overdue.length} /></strong><span>Overdue</span></div>
          <div className="stat-tile"><span className="stat-icon soft"><CircleCheck size={16} /></span><strong><CountUp value={weekDone} /></strong><span>Completed This Week</span></div>
        </div>
        <div className="completion-card"><div className="completion-top"><span className="eyebrow">Overall Progress</span></div><svg className="gauge" viewBox="0 0 120 66" aria-hidden="true"><path className="gauge-bg" d="M10 60 A50 50 0 0 1 110 60" pathLength="100" /><path className="gauge-fill" d="M10 60 A50 50 0 0 1 110 60" pathLength="100" strokeDasharray={`${percent} 100`} /></svg><div className="completion-number" role="img" aria-label={`${percent}% of tasks completed`}>{percent}<span>%</span></div><p>{done.length} of {working.length} Tasks Completed</p><p className="po-ontime">On-time Rate: <strong>{onTimeRate === null ? '—' : `${onTimeRate}%`}</strong> <span>{dated.length ? `(${onTime} of ${dated.length} by the due date)` : '(no finished tasks with a due date yet)'}</span></p><div className="progress-track" role="progressbar" aria-label="Tasks completed" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${percent}%` }} /></div></div>
      </div>
      <div className="po-status-strip" aria-label="Tasks by status">{statusCounts.map(([value, count]) => <span key={value} className={`status-label ${statusClass(value)}`}>{statusLabel(value)} <strong>{count}</strong></span>)}</div>
      <div className="po-row">
        <div className="week-card"><div className="week-copy"><h3>Weekly Activity</h3><span>Tasks completed each day.</span><div className="week-total"><strong>{weekDone}</strong><small>{weekDone === 1 ? 'Task' : 'Tasks'} This Week</small></div></div>
          <div className="week-bars" role="img" aria-label={`Tasks finished this week: ${week.map((day) => `${day.label} ${day.done}`).join(', ')}`}>{week.map((day) => <div key={day.key} className={`week-bar ${day.future ? 'future' : ''} ${day.today ? 'today' : ''} ${!day.done && !day.future ? 'empty' : ''}`}><span className="bar-track"><span className="bar-fill" style={{ height: day.future ? '100%' : `${Math.max(14, day.done / weekMax * 100)}%` }}>{day.today && day.done > 0 && <em>{day.done}</em>}</span></span><span className="bar-label">{day.label}</span></div>)}</div>
        </div>
        <section className="po-card" aria-label="Task Ageing"><div className="aging-head"><span className="stat-icon dark"><Hourglass size={16} /></span><div><h3>Task Ageing</h3><span>{aged.length ? `Average ${average} ${average === 1 ? 'day' : 'days'} · oldest ${Math.max(...aged)} days` : 'No open tasks.'}</span></div></div><div className="aging-bands">{AGE_BUCKETS.map(([label, low, high, tone]) => <span key={label} className={`aging-band ${tone}`}><strong>{aged.filter((age) => age >= low && age <= high).length}</strong><span>{label}</span></span>)}</div></section>
      </div>
      {(overdue.length > 0 || repeats.length > 0 || blocked > 0) && <div className="attention-band po-attention"><CircleAlert size={16} /><span>Needs Attention</span>{overdue.length > 0 && <em>{overdue.length} Overdue</em>}{repeats.length > 0 && <em>{repeats.length} Picked Again, Not Done</em>}{blocked > 0 && <em>{blocked} Blocked or Waiting</em>}</div>}
      {bauList.length > 0 && <section className="po-card po-bau" aria-label="BAU"><h3>BAU <span className="muted">· {bauList.filter((item) => item.todayDone).length} of {bauList.filter((item) => item.todayDue).length} done today</span></h3><ul>{bauList.map(({ task, days, rate, todayDue, todayDone }) => <li key={task.id}><button className="link-button" onClick={() => onOpenTask(task)}>{task.title}</button><span className="bau-dots" role="img" aria-label={`Last ${days.length} BAU days, oldest first: ${[...days].reverse().map((item) => item.done ? 'done' : item.today ? 'today, not yet' : 'missed').join(', ')}`}>{[...days].reverse().map((item) => <i key={item.day} className={`${item.done ? 'done' : ''} ${item.today ? 'today' : ''}`} title={`${formatDate(item.day)}: ${item.done ? 'done' : item.today ? 'not yet' : 'missed'}`} />)}</span><span className={`bau-badge ${todayDone ? 'done' : ''}`}>{!todayDue ? 'Not today' : todayDone ? 'Done today' : 'Not yet today'}</span><small>{rate === null ? 'New' : `Done ${rate}% of days`} · {repeatLabel(task.repeat)}</small></li>)}</ul></section>}
      <section className="po-card po-latest"><div className="po-latest-head"><h3>Their Tasks <span className="muted">· {latest.length}</span></h3><span className="po-projects-line">{leads.map((item) => <span key={item.project}><Crown size={12} />{item.project} <em>{item.role}</em></span>)}{member.map((item) => <span key={item}><FolderKanban size={12} />{item}</span>)}<span className="muted">Given to others: {given}</span></span></div>{latest.length ? <div className="task-list po-task-list">{latest.map((task) => renderTask(task))}</div> : <p className="muted">No tasks yet.</p>}</section>
      <div className="form-actions"><span className="muted po-live"><span className="sync-dot" />Live · updated {synced ? synced.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : 'just now'}</span><button className="button" onClick={onClose}>Close</button>{tasks.length > 0 && <button className="button primary" onClick={onShowTasks}><ListChecks size={15} />Show all their tasks</button>}</div>
    </div>
  </Modal>;
}

// Stepping out of a task you accepted: always with a reason, which goes to whoever gave it and your manager.
function StepOut({ task, onSave, onClose }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    setBusy(true); setError('');
    try { await onSave(task, reason.trim()); onClose(); } catch (error) { setError(error.message); setBusy(false); }
  }
  return <Modal title="Step out of this task" subtitle={task.title} onClose={onClose} busy={busy}>
    <form className="step-out-form" onSubmit={submit}>
      <label>Why can’t you do it?<textarea aria-label="Why can’t you do it?" value={reason} onChange={(event) => setReason(event.target.value)} required minLength={3} maxLength={500} rows={3} placeholder="e.g. Pulled onto the audit this week" autoFocus /></label>
      <p className="muted">{task.assignedBy ? `${task.assignedBy} and your manager` : 'Your manager'} will be told, with your reason. Anyone else on the task keeps working on it.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="form-actions"><button type="button" className="button" onClick={onClose} disabled={busy}>Cancel</button><button className="button danger" disabled={busy || reason.trim().length < 3}>{busy ? 'Saving…' : 'Step out'}</button></div>
    </form>
  </Modal>;
}

// The bell: reasons people gave for declining, stepping out or moving a date, on tasks you gave or for people you manage.
function NotificationBell({ notifications, onRead, onOpenTask }) {
  const items = notifications?.items || [];
  const unread = notifications?.unread || 0;
  return <details className="notification-menu" onToggle={(event) => { if (!event.currentTarget.open && unread) onRead().catch(() => {}); }}>
    <summary aria-label={unread ? `Notifications, ${unread} new` : 'Notifications'} title="Notifications"><Bell size={17} />{unread > 0 && <span className="notification-count">{unread > 9 ? '9+' : unread}</span>}</summary>
    <div className="notification-dropdown">
      <div className="notification-head"><strong>Notifications</strong>{unread > 0 && <button className="link-button" onClick={() => onRead().catch(() => {})}>Mark all read</button>}</div>
      {items.length ? <ul>{items.map((item) => <li key={item.id} className={item.read ? '' : 'unread'}><button onClick={() => { if (!item.read) onRead([item.id]).catch(() => {}); if (item.taskId) onOpenTask(item.taskId); }}><span className="notification-message">{item.message}</span>{item.reason && <span className="notification-reason">“{item.reason}”</span>}<small>{formatDateTime(item.createdAt)}</small></button></li>)}</ul> : <p className="muted notification-empty">Nothing yet. When someone declines, steps out of or moves the date of a task you gave them (or someone you manage does), you’ll see why here.</p>}
    </div>
  </details>;
}

