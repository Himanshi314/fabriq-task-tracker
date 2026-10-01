import { z } from 'zod';
import { STATUSES, PRIORITIES, ROLES } from '../shared/constants.js';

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
  workstream: name,
  status: z.enum(STATUSES),
  priority: z.enum(PRIORITIES),
  ownerId: z.union([z.uuid(), z.literal('')]),
  assigned: date,
  due: date,
  notes: z.string().max(10000),
}).strict();
export const patchTaskSchema = taskSchema.partial().extend({ version: versionSchema }).strict();
// Assignees can only report progress on their own tasks.
export const assigneePatchSchema = taskSchema.pick({ status: true, notes: true }).partial().extend({ version: versionSchema }).strict();
export const loginSchema = z.object({ email: z.email().trim().toLowerCase().max(254), password: z.string().min(1).max(128) }).strict();
export const passwordSchema = z.string().min(12, 'Use at least 12 characters.').max(128);
export const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(128), newPassword: passwordSchema }).strict();
export const catalogSchema = z.object({ name }).strict();
export const createUserSchema = z.object({ name, email: z.email().trim().toLowerCase().max(254), role: z.enum(ROLES), ownerId: z.uuid().optional(), password: passwordSchema }).strict();
export const patchUserSchema = z.object({ name: name.optional(), role: z.enum(ROLES).optional(), ownerId: z.uuid().optional(), active: z.boolean().optional() }).strict().refine((value) => Object.keys(value).length > 0, 'Provide a change.');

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
