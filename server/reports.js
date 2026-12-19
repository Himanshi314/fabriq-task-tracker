import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import { STATUSES, statusLabel, summarize } from '../shared/constants.js';

export function csvCell(value) {
  let text = String(value ?? '');
  // Excel must treat user-entered formulas as plain text, including leading whitespace.
  if (/^[\s\u0000-\u001f]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

// Who accepted, who hasn't answered and who declined or stepped out (with their reason), for each person on a task.
const answerText = (name, acceptance, reason) => !name ? '' : acceptance === 'declined' ? `${name}: declined${reason ? ` (${reason})` : ''}` : acceptance === 'pending' ? `${name}: waiting to accept` : `${name}: accepted`;
const answers = (task) => [answerText(task.owner, task.acceptance, task.declineReason), ...(task.partners || []).map((p) => answerText(p.name, p.acceptance, p.declineReason))].filter(Boolean).join('; ');
export function createCsv(tasks, today) {
  const header = ['S.no', 'Department', 'Project', 'Task', 'Status', 'Priority', 'Assigned to', 'Assigned by', 'Assigned on', 'Due date', 'Days left', 'Notes', 'Shared with', 'Answers & reasons', 'Times date moved', 'Last updated', 'Updated by', 'Completed on'];
  const rows = tasks.map((task, i) => [i + 1, task.department, task.workstream, task.title, statusLabel(task.status), task.priority, task.owner, task.assignedBy, task.assigned, task.due, task.status !== 'Done' && task.due ? Math.round((Date.parse(task.due) - Date.parse(today)) / 86400000) : '', task.notes, (task.partners || []).map((p) => p.name).join(', '), answers(task), task.dueChanges || 0, task.updatedAt, task.updatedBy, task.status === 'Done' ? task.completedAt || '' : '']);
  return '\uFEFF' + [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
}

const colors = { 'Not started': [105, 115, 124], 'In progress': [45, 109, 197], Blocked: [193, 68, 57], 'Dependent on others': [176, 120, 30], Done: [36, 118, 82] };
export function createPdf(tasks, departments, today, scope) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  doc.setProperties({ title: 'fabrIQ Setup Status Report', author: 'fabrIQ', subject: `Setup status as of ${today}` });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const margin = 36;
  const summary = summarize(tasks, today);
  doc.setFillColor(23, 55, 47);
  doc.rect(0, 0, width, 70, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.text('fabrIQ Setup Status Report', margin, 30);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text('An Analog & MEIL JV', margin, 44);
  doc.setFontSize(10);
  doc.text(`${scope || 'All departments'}  |  As of ${today}`, margin, 60);
  doc.setTextColor(23, 55, 47);
  doc.setFontSize(18);
  doc.text(`${summary.percent}% complete`, margin, 101);
  doc.setFontSize(11);
  doc.text(`${summary.done} of ${summary.total} tasks done  |  ${summary.overdue} overdue  |  ${summary.missingDue} open tasks without a due date`, margin, 120);
  let x = margin;
  for (const status of STATUSES) {
    doc.setTextColor(...colors[status]);
    doc.text(`${statusLabel(status)}: ${summary.counts[status]}`, x, 145);
    x += 150;
  }
  const table = (options) => autoTable(doc, {
    margin: { left: margin, right: margin, top: 36, bottom: 32 },
    styles: { fontSize: 8, cellPadding: 6, overflow: 'linebreak', textColor: [40, 49, 46] },
    headStyles: { fillColor: [23, 55, 47], textColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: [245, 247, 246] },
    rowPageBreak: 'avoid',
    ...options,
  });
  table({
    startY: 163,
    head: [['Department', 'Total', ...STATUSES.map(statusLabel), 'Completion', 'Overdue']],
    body: departments.map((department) => {
      const s = summarize(tasks.filter((task) => task.departmentId === department.id), today);
      return [department.name, s.total, s.counts['Not started'], s.counts['In progress'], s.counts.Blocked, s.counts['Dependent on others'], s.done, `${s.percent}%`, s.overdue];
    }),
  });
  function heading(text) {
    let y = doc.lastAutoTable.finalY + 27;
    if (y > height - 90) { doc.addPage(); y = 46; }
    doc.setTextColor(23, 55, 47);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text(text, margin, y);
    return y + 12;
  }
  const overdue = tasks.filter((task) => task.status !== 'Done' && task.due && task.due < today);
  if (overdue.length) table({
    startY: heading('Overdue tasks - needs attention'),
    head: [['Task', 'Department', 'Assigned to', 'Due date', 'Status', 'Next step']],
    body: overdue.map((task) => [task.title, task.department, task.owner || 'Unassigned', task.due, task.status, task.notes || '-']),
  });
  for (const department of departments) {
    const list = tasks.filter((task) => task.departmentId === department.id);
    if (!list.length) continue;
    table({
      startY: heading(`${department.name} - detailed task list`),
      head: [['Project', 'Task', 'Status', 'Priority', 'Assigned to', 'Assigned by', 'Assigned on', 'Due', 'Notes / next step']],
      body: list.map((task) => [task.workstream, task.title, task.status, task.priority, task.owner || 'Unassigned', task.assignedBy || '-', task.assigned || '-', task.due || '-', task.notes || '-']),
      columnStyles: { 0: { cellWidth: 80 }, 1: { cellWidth: 135 }, 2: { cellWidth: 62 }, 3: { cellWidth: 44 }, 4: { cellWidth: 60 }, 5: { cellWidth: 60 }, 6: { cellWidth: 58 }, 7: { cellWidth: 58 }, 8: { cellWidth: 'auto' } },
    });
  }
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(115, 125, 119);
    doc.setFontSize(8);
    doc.text('fabrIQ (An Analog & MEIL JV) | Internal', margin, height - 15);
    doc.text(`Page ${page} of ${pages}`, width - margin, height - 15, { align: 'right' });
  }
  return Buffer.from(doc.output('arraybuffer'));
}
