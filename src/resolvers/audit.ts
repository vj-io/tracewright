// Status: generated, not run
// Audit tab resolvers: the list and the CSV export (bonus B1, at most 5,000 rows).
import * as sql from '../adapters/sql';
import type { AuditRecord } from '../adapters/sql';
import { AppError } from '../lib/envelope';
import { isIsoInstant } from '../lib/time';
import { displayNames, nameOf, targetTypeOf } from '../lib/views';
import type { AuditEntry } from '../shared/types';
import { optionalText, requireProjectPermission, text, type Handlers } from './context';

export const EXPORT_MAX_ROWS = 5000;
const LIST_MAX_ROWS = 500;

function instant(value: unknown, field: string): string | undefined {
  const v = optionalText(value, field, 40);
  if (v !== undefined && !isIsoInstant(v)) throw new AppError('VALIDATION', `${field} must be a date and time with a zone, for example 2026-12-19T06:00:00Z.`);
  return v;
}

/** One CSV cell, quoted; a leading = + - @ is defused so a spreadsheet never runs it as a formula. */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

const entry = (r: AuditRecord, names: Map<string, string>): AuditEntry => ({
  auditId: r.auditId,
  at: r.at,
  actor: nameOf(names, r.actor),
  action: r.action,
  targetType: targetTypeOf(r.action),
  targetId: r.target,
  detail: r.detail,
});

export const auditResolvers: Pick<Handlers, 'listAudit' | 'exportAudit'> = {
  async listAudit(payload) {
    const projectKey = text(payload.projectKey, 'projectKey');
    const action = optionalText(payload.action, 'action', 48);
    const limit = typeof payload.limit === 'number' && Number.isInteger(payload.limit) && payload.limit > 0 ? Math.min(payload.limit, LIST_MAX_ROWS) : 100;
    await requireProjectPermission('BROWSE_PROJECTS', projectKey);
    const project = await sql.getProjectByKey(projectKey);
    if (!project) return [];
    const rows = await sql.listAudit(project.projectId, { ...(action ? { action } : {}), limit });
    const names = await displayNames(rows.map((r) => r.actor));
    return rows.map((r) => entry(r, names));
  },

  async exportAudit(payload) {
    const projectKey = text(payload.projectKey, 'projectKey');
    const from = instant(payload.from, 'from');
    const to = instant(payload.to, 'to');
    await requireProjectPermission('BROWSE_PROJECTS', projectKey);
    const project = await sql.getProjectByKey(projectKey);
    const rows = project ? await sql.listAudit(project.projectId, { from, to, limit: EXPORT_MAX_ROWS }) : [];
    // Account ids, not names: the export is the record.
    const lines = rows.map((r) =>
      [r.at, r.actor, r.action, targetTypeOf(r.action), r.target, JSON.stringify(r.detail)].map(cell).join(','),
    );
    return {
      filename: `tracewright-audit-${projectKey}.csv`,
      csv: ['at,actor,action,target_type,target_id,detail', ...lines].join('\n'),
    };
  },
};
