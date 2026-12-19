import { passwordProblem } from '../shared/password.js';
import { z } from 'zod';
import { STATUSES, PRIORITIES, ROLES, COMPANIES } from '../shared/constants.js';

const name = z.string().trim().min(1).max(80);
const date = z.string().refine((value) => {
  if (value === '') return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, 'Use a valid date in YYYY-MM-DD format.');
export const versionSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const taskSchema = z.object({
  title: z.string().trim().min(1, 'Task title is required.').max(200),
  departmentId: z.uuid(),
  // The project; optional, since a quick ask doesn't always belong to one.
  workstream: z.string().trim().max(80),
  status: z.enum(STATUSES),
  priority: z.enum(PRIORITIES),
  ownerId: z.union([z.uuid(), z.literal('')]),
  assigned: date,
  due: date,
  notes: z.string().max(10000),
  // Others who work on the task together with the person it's given to.
  partners: z.array(z.uuid()).max(10).default([]),
  // BAU: '' for a normal task, or which days it comes back on.
  repeat: z.enum(['', 'weekdays', 'mon-sat', 'daily']).default(''),
}).strict();
// A new task may sit under another task as its subtask.
export const createTaskSchema = taskSchema.extend({ parked: z.boolean().default(false), parentId: z.string().trim().max(100).regex(/^[A-Za-z0-9_-]*$/, 'Choose an existing task.').default('') }).strict();
// An Admin changes only a login's access; everything else about accounts is the Super Admin's.
export const adminRoleSchema = z.object({ role: z.enum(ROLES) }).strict();
const time = z.union([z.literal(''), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a valid time.')]);
export const patchTaskSchema = taskSchema.partial().extend({ version: versionSchema, dueReason: z.string().trim().max(500).optional() }).strict();
// Whoever asked can still change their ask until it's accepted, or anytime on a task they gave themselves.
export const requesterPatchSchema = taskSchema.pick({ title: true, assigned: true, departmentId: true, workstream: true, priority: true, ownerId: true, due: true, notes: true, partners: true, repeat: true }).partial().extend({ version: versionSchema, dueReason: z.string().trim().max(500).optional() }).strict();
export const acceptSchema = z.object({ start: z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the date you’ll start on.')]).default(''), due: z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the date you’ll finish by.')]), dueTime: time.default(''), version: versionSchema }).strict();
export const todayPickSchema = z.object({ picked: z.boolean() }).strict();
export const bauDoneSchema = z.object({ done: z.boolean() }).strict();
export const declineSchema = z.object({ reason: z.string().trim().min(3, 'Say why you can’t take this on.').max(500), version: versionSchema }).strict();
export const dueChangeSchema = z.object({ due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the new date.'), dueTime: time.default(''), reason: z.string().trim().min(3, 'Say why the date is moving.').max(500), version: versionSchema }).strict();
// Assignees can only report progress on their own tasks.
export const assigneePatchSchema = taskSchema.pick({ status: true, notes: true, partners: true, assigned: true, due: true }).partial().extend({ version: versionSchema, dueReason: z.string().trim().max(500).optional() }).strict();
// 'joint' is the company-neutral Super Admin sign-in; only admin accounts may use it.
export const loginSchema = z.object({ email: z.email().trim().toLowerCase().max(254), password: z.string().min(1).max(128), company: z.enum([...COMPANIES, 'joint'], { error: 'Choose your company.' }) }).strict();
export const passwordSchema = z.string().superRefine((value, ctx) => { const problem = passwordProblem(value); if (problem) ctx.addIssue({ code: 'custom', message: problem }); });
export const signupSchema = z.object({ email: z.email().trim().toLowerCase().max(254), password: passwordSchema, company: z.enum(COMPANIES, { error: 'Choose your company.' }) }).strict();
const projectIds = z.array(z.uuid()).max(100).default([]);
export const profileSchema = z.object({
  name,
  // Not asked any more: people are reached on their work email. Older clients may still send it.
  phone: z.string().trim().max(20).optional(),
  company: z.enum(COMPANIES, { error: 'Choose your company.' }),
  managerEmail: z.union([z.email('Enter your manager’s work email.').trim().toLowerCase().max(254), z.literal('')]),
  working: projectIds, leading: projectIds,
  // The lead role for each project in leading (Owner when left out).
  leadRoles: z.record(z.string().max(64), z.string().max(64)).optional(),
}).strict();
export const forgotSchema = z.object({ email: z.email('Enter your work email.').trim().toLowerCase().max(254) }).strict();
export const resetSchema = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/, 'This reset link is not valid.'), password: passwordSchema }).strict();
export const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(128), newPassword: passwordSchema }).strict();
// "Waiting on" someone: the person and why. Resolving can say what happened.
export const dependencySchema = z.object({ ownerId: z.uuid('Choose the person you are waiting on.'), reason: z.string().trim().min(3, 'Say what you are waiting for.').max(500) }).strict();
export const resolveDependencySchema = z.object({ note: z.string().trim().max(500).default('') }).strict();
export const projectSchema = z.object({ name }).strict();
export const catalogSchema = z.object({ name }).strict();
export const leadSchema = z.object({ roleId: z.string().max(64).optional() }).strict();
export const deleteUserSchema = z.object({ confirmEmail: z.email().trim().toLowerCase().max(254), moveTo: z.union([z.uuid(), z.literal('')]).default('') }).strict();
export const createUserSchema = z.object({ name, email: z.email().trim().toLowerCase().max(254), role: z.enum(ROLES), ownerId: z.union([z.uuid(), z.literal('')]).optional(), password: passwordSchema }).strict();
export const patchUserSchema = z.object({ name: name.optional(), role: z.enum(ROLES).optional(), ownerId: z.union([z.uuid(), z.literal('')]).optional(), active: z.boolean().optional() }).strict().refine((value) => Object.keys(value).length > 0, 'Provide a change.');

export function validateDates(task) {
  if (task.assigned && task.due && task.due < task.assigned) {
    const error = new Error('Due date cannot be before the assigned date.');
    error.status = 400;
    throw error;
  }
}

export function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

export const displayOrderSchema = z.object({ ids: z.array(z.string().min(1).max(64)).max(500) }).strict();
