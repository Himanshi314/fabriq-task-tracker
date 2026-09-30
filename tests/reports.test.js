import { test } from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, createCsv, createPdf } from '../server/reports.js';
import { summarize } from '../shared/constants.js';

test('CSV safely escapes text and neutralizes formulas in Excel', () => {
  assert.equal(csvCell('hello, "friend"\nnext'), '"hello, ""friend""\nnext"');
  for (const value of ['=SUM(A1:A2)', '+cmd', '-cmd', '@cmd', ' \t=cmd', '\tcmd']) assert.ok(csvCell(value).startsWith('"\''));
  assert.equal(csvCell('Normal task'), '"Normal task"');
  assert.equal(csvCell(null), '""');
  assert.ok(createCsv([], '2026-09-30').startsWith('\uFEFF'));
});

test('overdue and missing-date alerts use the application date and exclude completed tasks', () => {
  const summary = summarize([
    { status: 'Not started', due: '2026-09-29' }, { status: 'In progress', due: '2026-09-30' },
    { status: 'Blocked', due: '' }, { status: 'Done', due: '2026-09-20' }, { status: 'Done', due: '' },
  ], '2026-09-30');
  assert.equal(summary.total, 5); assert.equal(summary.percent, 40); assert.equal(summary.overdue, 1); assert.equal(summary.missingDue, 1);
  assert.equal(summarize([], '2026-09-30').percent, 0);
});

test('PDF reports paginate large task lists and include overdue tasks', () => {
  const tasks = Array.from({ length: 80 }, (_, i) => ({ title: `Task ${i}`, departmentId: 'hr', department: 'HR', workstream: 'Office setup', status: i === 0 ? 'Blocked' : 'In progress', priority: 'High', owner: 'Shashi', assigned: '2026-09-01', due: '2026-09-25', notes: 'A detailed next step for the vendor. '.repeat(8) }));
  const pdf = createPdf(tasks, [{ id: 'hr', name: 'HR' }], '2026-09-30', 'HR').toString();
  assert.match(pdf, /Overdue tasks/);
  assert.match(pdf, /Task 79/);
  assert.ok((pdf.match(/\/Type \/Page\b/g) || []).length > 3);
  assert.match(createPdf([], [{ id: 'hr', name: 'HR' }], '2026-09-30').toString(), /0% complete/);
});
