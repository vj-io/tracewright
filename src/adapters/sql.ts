// Status: run locally
// Typed access to the six tw_ tables in Forge SQL (tw-db).
// Every value is a bound parameter. The only text built in code is the number of '?' in an
// IN list and LIMIT, which is clamped to an integer first (bound LIMIT is not relied on).
import { sql } from '@forge/sql';
import type { Classification, Kind, LinkState, LinkType, RuleHit, Severity } from '../shared/types';
import { fromSqlDateTime, toSqlDateTime } from '../lib/time';

// ---------- records (camelCase, ISO times) ----------

export type GraphStatus = 'pending' | 'accepted' | 'rejected' | 'skipped';
export type EvidenceKind = 'run' | 'attestation' | 'baseline';
export type EvidenceSource = 'bench' | 'simulated' | 'manual' | 'seed';
export type EvidenceResult = 'pass' | 'fail';

export type ArtifactRecord = {
  issueId: string;
  issueKey: string;
  projectId: string;
  projectKey: string;
  kind: Kind;
  title: string;
  severity: Severity;
  effSeverity: Severity;
  contentText: string;
  contentHash: string;
  revision: number;
  ownerAccountId: string | null;
  fixVersions: string[];
  deleted: boolean;
  createdAt: string;
  updatedAt: string;
};

export type LinkRecord = {
  linkId: string;
  projectId: string;
  fromIssueId: string;
  toIssueId: string;
  linkType: LinkType;
  state: LinkState;
  suspectChangeId: string | null;
  provenByEvidenceId: string | null;
  provenAt: string | null;
  taskIssueKey: string | null;
  taskForChangeId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ChangeRecord = {
  changeId: string;
  issueId: string;
  projectId: string;
  fromRevision: number;
  toRevision: number;
  beforeHash: string;
  afterHash: string;
  beforeText: string;
  afterText: string;
  classification: Classification;
  reasons: RuleHit[];
  actorAccountId: string | null;
  escalatedBy: string | null;
  escalationReason: string | null;
  escalatedAt: string | null;
  createdAt: string;
};

export type EvidenceRecord = {
  evidenceId: string;
  projectId: string;
  kind: EvidenceKind;
  testIssueId: string | null;
  linkId: string | null;
  result: EvidenceResult;
  source: EvidenceSource;
  externalRunId: string | null;
  reportUrl: string | null;
  summary: string;
  /** Issue id to the revision this evidence applies to. Empty until recompute stamps it. */
  covers: Record<string, number>;
  actorAccountId: string | null;
  runAt: string;
  recordedAt: string;
  graphStatus: GraphStatus;
  graphExternalId: string | null;
};

export type ImpactRecord = {
  changeId: string;
  issueId: string;
  projectId: string;
  /** The stored Cone JSON (API spec type Cone). */
  cone: unknown;
  coneNodes: number;
  suspectLinks: number;
  score: number;
  truncated: boolean;
  readinessBefore: number | null;
  readinessAfter: number | null;
  recordCommentId: string | null;
  createdAt: string;
};

export type AuditRecord = {
  auditId: string;
  projectId: string | null;
  at: string;
  /** Account id, 'app' or 'bench'. */
  actor: string;
  action: string;
  /** Issue key, link id, change id or evidence id. */
  target: string;
  detail: Record<string, unknown>;
};

// ---------- helpers ----------

type Row = Record<string, any>;

async function selectOnce(query: string, params: unknown[]): Promise<Row[]> {
  const result = await sql.prepare<Row>(query).bindParams(...params).execute();
  return result.rows as Row[];
}

/** Forge SQL sometimes answers 502, 503 or 504 (seen on a live site). A read is safe to send once more; a write is not. */
const isGatewayError = (error: unknown) =>
  [502, 503, 504].includes((error as { responseDetails?: { status?: number } } | null)?.responseDetails?.status ?? 0);

async function select(query: string, params: unknown[]): Promise<Row[]> {
  try {
    return await selectOnce(query, params);
  } catch (error) {
    if (!isGatewayError(error)) throw error;
    return selectOnce(query, params);
  }
}

async function write(query: string, params: unknown[]): Promise<number> {
  const result = await sql.prepare<{ affectedRows: number }>(query).bindParams(...params).execute();
  return Number((result.rows as unknown as { affectedRows?: number }).affectedRows ?? 0);
}

function marks(count: number): string {
  return new Array(count).fill('?').join(', ');
}

function limitOf(value: number | undefined, fallback: number, max: number): number {
  const n = Math.trunc(Number.isFinite(value) ? (value as number) : fallback);
  return Math.min(Math.max(n, 1), max);
}

const dt = (iso: string | null | undefined) => (iso ? toSqlDateTime(iso) : null);
const iso = (value: unknown) => fromSqlDateTime(value as string | Date | null) ?? null;
const isoRequired = (value: unknown) => fromSqlDateTime(value as string | Date) ?? '';
const json = (text: unknown, fallback: unknown) => (typeof text === 'string' && text !== '' ? JSON.parse(text) : fallback);

// ---------- tw_artifact ----------

const ARTIFACT_COLUMNS =
  'issue_id, issue_key, project_id, project_key, kind, title, severity, eff_severity, content_text, content_hash, revision, owner_account_id, fix_versions, deleted, created_at, updated_at';

function toArtifact(r: Row): ArtifactRecord {
  return {
    issueId: String(r.issue_id),
    issueKey: r.issue_key,
    projectId: String(r.project_id),
    projectKey: r.project_key,
    kind: r.kind,
    title: r.title,
    severity: Number(r.severity) as Severity,
    effSeverity: Number(r.eff_severity) as Severity,
    contentText: r.content_text,
    contentHash: r.content_hash,
    revision: Number(r.revision),
    ownerAccountId: r.owner_account_id ?? null,
    fixVersions: r.fix_versions ? String(r.fix_versions).split('|') : [],
    deleted: Number(r.deleted) === 1,
    createdAt: isoRequired(r.created_at),
    updatedAt: isoRequired(r.updated_at),
  };
}

export async function getArtifact(issueId: string): Promise<ArtifactRecord | undefined> {
  const rows = await select(`SELECT ${ARTIFACT_COLUMNS} FROM tw_artifact WHERE issue_id = ?`, [issueId]);
  return rows[0] ? toArtifact(rows[0]) : undefined;
}

export async function getArtifactByKey(issueKey: string): Promise<ArtifactRecord | undefined> {
  const rows = await select(`SELECT ${ARTIFACT_COLUMNS} FROM tw_artifact WHERE issue_key = ? AND deleted = 0`, [issueKey]);
  return rows[0] ? toArtifact(rows[0]) : undefined;
}

/** Live artifacts of a project. Deleted ones are kept in the table but left out here. */
export async function listArtifacts(projectId: string): Promise<ArtifactRecord[]> {
  const rows = await select(`SELECT ${ARTIFACT_COLUMNS} FROM tw_artifact WHERE project_id = ? AND deleted = 0`, [projectId]);
  return rows.map(toArtifact);
}

export async function upsertArtifact(a: ArtifactRecord): Promise<void> {
  await write(
    `INSERT INTO tw_artifact (${ARTIFACT_COLUMNS}) VALUES (${marks(16)}) ON DUPLICATE KEY UPDATE ` +
      'issue_key = VALUES(issue_key), project_id = VALUES(project_id), project_key = VALUES(project_key), kind = VALUES(kind), ' +
      'title = VALUES(title), severity = VALUES(severity), eff_severity = VALUES(eff_severity), content_text = VALUES(content_text), ' +
      'content_hash = VALUES(content_hash), revision = VALUES(revision), owner_account_id = VALUES(owner_account_id), ' +
      'fix_versions = VALUES(fix_versions), deleted = VALUES(deleted), updated_at = VALUES(updated_at)',
    [
      a.issueId,
      a.issueKey,
      a.projectId,
      a.projectKey,
      a.kind,
      a.title,
      a.severity,
      a.effSeverity,
      a.contentText,
      a.contentHash,
      a.revision,
      a.ownerAccountId,
      a.fixVersions.join('|'),
      a.deleted ? 1 : 0,
      dt(a.createdAt),
      dt(a.updatedAt),
    ],
  );
}

export async function markArtifactDeleted(issueId: string, at: string): Promise<void> {
  await write('UPDATE tw_artifact SET deleted = 1, updated_at = ? WHERE issue_id = ?', [dt(at), issueId]);
}

/** Artifacts by issue id, deleted ones included (links and changes may still name them). */
export async function getArtifacts(issueIds: string[]): Promise<ArtifactRecord[]> {
  const unique = [...new Set(issueIds)];
  if (unique.length === 0) return [];
  const rows = await select(`SELECT ${ARTIFACT_COLUMNS} FROM tw_artifact WHERE issue_id IN (${marks(unique.length)})`, unique);
  return rows.map(toArtifact);
}

/** Live artifacts with the given issue keys. */
export async function getArtifactsByKeys(issueKeys: string[]): Promise<ArtifactRecord[]> {
  const unique = [...new Set(issueKeys)];
  if (unique.length === 0) return [];
  const rows = await select(`SELECT ${ARTIFACT_COLUMNS} FROM tw_artifact WHERE issue_key IN (${marks(unique.length)}) AND deleted = 0`, unique);
  return rows.map(toArtifact);
}

export type ProjectRef = { projectId: string; projectKey: string };

/** Projects with at least one live artifact. */
export async function listProjects(): Promise<ProjectRef[]> {
  const rows = await select('SELECT DISTINCT project_id, project_key FROM tw_artifact WHERE deleted = 0', []);
  return rows.map((r) => ({ projectId: String(r.project_id), projectKey: r.project_key }));
}

export async function getProjectByKey(projectKey: string): Promise<ProjectRef | undefined> {
  const rows = await select('SELECT project_id, project_key FROM tw_artifact WHERE project_key = ? LIMIT 1', [projectKey]);
  return rows[0] ? { projectId: String(rows[0].project_id), projectKey: rows[0].project_key } : undefined;
}

// ---------- tw_link ----------

const LINK_COLUMNS =
  'link_id, project_id, from_issue_id, to_issue_id, link_type, state, suspect_change_id, proven_by_evidence_id, proven_at, task_issue_key, task_for_change_id, created_at, updated_at';

function toLink(r: Row): LinkRecord {
  return {
    linkId: String(r.link_id),
    projectId: String(r.project_id),
    fromIssueId: String(r.from_issue_id),
    toIssueId: String(r.to_issue_id),
    linkType: r.link_type,
    state: r.state,
    suspectChangeId: r.suspect_change_id ?? null,
    provenByEvidenceId: r.proven_by_evidence_id ?? null,
    provenAt: iso(r.proven_at),
    taskIssueKey: r.task_issue_key ?? null,
    taskForChangeId: r.task_for_change_id ?? null,
    createdAt: isoRequired(r.created_at),
    updatedAt: isoRequired(r.updated_at),
  };
}

export async function getLink(linkId: string): Promise<LinkRecord | undefined> {
  const rows = await select(`SELECT ${LINK_COLUMNS} FROM tw_link WHERE link_id = ?`, [linkId]);
  return rows[0] ? toLink(rows[0]) : undefined;
}

export async function listLinksByProject(projectId: string): Promise<LinkRecord[]> {
  const rows = await select(`SELECT ${LINK_COLUMNS} FROM tw_link WHERE project_id = ?`, [projectId]);
  return rows.map(toLink);
}

export async function listLinksForIssue(issueId: string): Promise<LinkRecord[]> {
  const rows = await select(`SELECT ${LINK_COLUMNS} FROM tw_link WHERE from_issue_id = ? OR to_issue_id = ?`, [
    issueId,
    issueId,
  ]);
  return rows.map(toLink);
}

export async function upsertLink(l: LinkRecord): Promise<void> {
  await write(
    `INSERT INTO tw_link (${LINK_COLUMNS}) VALUES (${marks(13)}) ON DUPLICATE KEY UPDATE ` +
      'project_id = VALUES(project_id), from_issue_id = VALUES(from_issue_id), to_issue_id = VALUES(to_issue_id), ' +
      'link_type = VALUES(link_type), state = VALUES(state), suspect_change_id = VALUES(suspect_change_id), ' +
      'proven_by_evidence_id = VALUES(proven_by_evidence_id), proven_at = VALUES(proven_at), ' +
      'task_issue_key = VALUES(task_issue_key), task_for_change_id = VALUES(task_for_change_id), updated_at = VALUES(updated_at)',
    [
      l.linkId,
      l.projectId,
      l.fromIssueId,
      l.toIssueId,
      l.linkType,
      l.state,
      l.suspectChangeId,
      l.provenByEvidenceId,
      dt(l.provenAt),
      l.taskIssueKey,
      l.taskForChangeId,
      dt(l.createdAt),
      dt(l.updatedAt),
    ],
  );
}

export type LinkStateColumns = Pick<LinkRecord, 'state' | 'suspectChangeId' | 'provenByEvidenceId' | 'provenAt'>;

/** The cached proof state only, so a concurrent task write on the same row is never overwritten (recompute only, ER-27). */
export async function setLinkState(linkId: string, c: LinkStateColumns, at: string): Promise<void> {
  await write(
    'UPDATE tw_link SET state = ?, suspect_change_id = ?, proven_by_evidence_id = ?, proven_at = ?, updated_at = ? WHERE link_id = ?',
    [c.state, c.suspectChangeId, c.provenByEvidenceId, dt(c.provenAt), dt(at), linkId],
  );
}

/** Links of a project plus links from other projects into its artifacts. */
export async function listLinksTouchingProject(projectId: string): Promise<LinkRecord[]> {
  const rows = await select(
    `SELECT ${LINK_COLUMNS} FROM tw_link WHERE project_id = ? OR to_issue_id IN (SELECT issue_id FROM tw_artifact WHERE project_id = ?)`,
    [projectId, projectId],
  );
  return rows.map(toLink);
}

/** Records the re-verification task made for a link and the change it answers. */
export async function setLinkTask(linkId: string, taskIssueKey: string, changeId: string | null, at: string): Promise<void> {
  await write('UPDATE tw_link SET task_issue_key = ?, task_for_change_id = ?, updated_at = ? WHERE link_id = ?', [
    taskIssueKey,
    changeId,
    dt(at),
    linkId,
  ]);
}

/** Links whose ends no longer exist are removed by recompute (data model section 4). */
export async function deleteLink(linkId: string): Promise<void> {
  await write('DELETE FROM tw_link WHERE link_id = ?', [linkId]);
}

// ---------- tw_change ----------

const CHANGE_COLUMNS =
  'change_id, issue_id, project_id, from_revision, to_revision, before_hash, after_hash, before_text, after_text, classification, reasons, actor_account_id, escalated_by, escalation_reason, escalated_at, created_at';

function toChange(r: Row): ChangeRecord {
  return {
    changeId: r.change_id,
    issueId: String(r.issue_id),
    projectId: String(r.project_id),
    fromRevision: Number(r.from_revision),
    toRevision: Number(r.to_revision),
    beforeHash: r.before_hash,
    afterHash: r.after_hash,
    beforeText: r.before_text,
    afterText: r.after_text,
    classification: r.classification,
    reasons: json(r.reasons, []),
    actorAccountId: r.actor_account_id ?? null,
    escalatedBy: r.escalated_by ?? null,
    escalationReason: r.escalation_reason ?? null,
    escalatedAt: iso(r.escalated_at),
    createdAt: isoRequired(r.created_at),
  };
}

export async function insertChange(c: ChangeRecord): Promise<void> {
  await write(`INSERT INTO tw_change (${CHANGE_COLUMNS}) VALUES (${marks(16)})`, [
    c.changeId,
    c.issueId,
    c.projectId,
    c.fromRevision,
    c.toRevision,
    c.beforeHash,
    c.afterHash,
    c.beforeText,
    c.afterText,
    c.classification,
    JSON.stringify(c.reasons),
    c.actorAccountId,
    c.escalatedBy,
    c.escalationReason,
    dt(c.escalatedAt),
    dt(c.createdAt),
  ]);
}

export async function getChange(changeId: string): Promise<ChangeRecord | undefined> {
  const rows = await select(`SELECT ${CHANGE_COLUMNS} FROM tw_change WHERE change_id = ?`, [changeId]);
  return rows[0] ? toChange(rows[0]) : undefined;
}

/** Newest first. */
export async function listChangesByIssue(issueId: string): Promise<ChangeRecord[]> {
  const rows = await select(`SELECT ${CHANGE_COLUMNS} FROM tw_change WHERE issue_id = ? ORDER BY created_at DESC, change_id DESC`, [
    issueId,
  ]);
  return rows.map(toChange);
}

/** Newest first; limit defaults to 50 and is capped at 200 (API spec, listChanges). */
export async function listChangesByProject(projectId: string, limit = 50): Promise<ChangeRecord[]> {
  const rows = await select(
    `SELECT ${CHANGE_COLUMNS} FROM tw_change WHERE project_id = ? ORDER BY created_at DESC, change_id DESC LIMIT ${limitOf(limit, 50, 200)}`,
    [projectId],
  );
  return rows.map(toChange);
}

/** Escalation turns the same row semantic with a raised to_revision (engine spec 5). */
export async function markChangeEscalated(
  changeId: string,
  toRevision: number,
  by: string,
  reason: string,
  at: string,
): Promise<void> {
  await write(
    "UPDATE tw_change SET classification = 'semantic', to_revision = ?, escalated_by = ?, escalation_reason = ?, escalated_at = ? WHERE change_id = ?",
    [toRevision, by, reason, dt(at), changeId],
  );
}

/** Every change of these issues, oldest first (the engine reads revisions from them). */
export async function listChangesForIssues(issueIds: string[]): Promise<ChangeRecord[]> {
  if (issueIds.length === 0) return [];
  const rows = await select(
    `SELECT ${CHANGE_COLUMNS} FROM tw_change WHERE issue_id IN (${marks(issueIds.length)}) ORDER BY created_at, change_id`,
    issueIds,
  );
  return rows.map(toChange);
}

// ---------- tw_evidence ----------

const EVIDENCE_COLUMNS =
  'evidence_id, project_id, kind, test_issue_id, link_id, result, source, external_run_id, report_url, summary, covers, actor_account_id, run_at, recorded_at, graph_status, graph_external_id';

function toEvidence(r: Row): EvidenceRecord {
  return {
    evidenceId: r.evidence_id,
    projectId: String(r.project_id),
    kind: r.kind,
    testIssueId: r.test_issue_id == null ? null : String(r.test_issue_id),
    linkId: r.link_id == null ? null : String(r.link_id),
    result: r.result,
    source: r.source,
    externalRunId: r.external_run_id ?? null,
    reportUrl: r.report_url ?? null,
    summary: r.summary,
    covers: json(r.covers, {}),
    actorAccountId: r.actor_account_id ?? null,
    runAt: isoRequired(r.run_at),
    recordedAt: isoRequired(r.recorded_at),
    graphStatus: r.graph_status,
    graphExternalId: r.graph_external_id ?? null,
  };
}

/**
 * Inserts one evidence row. A second run with the same test and external run id hits the unique key
 * and changes nothing; the function then answers false.
 */
export async function insertEvidence(e: EvidenceRecord): Promise<boolean> {
  const affected = await write(
    `INSERT INTO tw_evidence (${EVIDENCE_COLUMNS}) VALUES (${marks(16)}) ON DUPLICATE KEY UPDATE evidence_id = evidence_id`,
    [
      e.evidenceId,
      e.projectId,
      e.kind,
      e.testIssueId,
      e.linkId,
      e.result,
      e.source,
      e.externalRunId,
      e.reportUrl,
      e.summary,
      JSON.stringify(e.covers),
      e.actorAccountId,
      dt(e.runAt),
      dt(e.recordedAt),
      e.graphStatus,
      e.graphExternalId,
    ],
  );
  return affected === 1;
}

export async function getEvidence(evidenceId: string): Promise<EvidenceRecord | undefined> {
  const rows = await select(`SELECT ${EVIDENCE_COLUMNS} FROM tw_evidence WHERE evidence_id = ?`, [evidenceId]);
  return rows[0] ? toEvidence(rows[0]) : undefined;
}

export async function listEvidenceByIds(evidenceIds: string[]): Promise<EvidenceRecord[]> {
  const unique = [...new Set(evidenceIds)];
  if (unique.length === 0) return [];
  const rows = await select(`SELECT ${EVIDENCE_COLUMNS} FROM tw_evidence WHERE evidence_id IN (${marks(unique.length)})`, unique);
  return rows.map(toEvidence);
}

export async function findRunByExternalId(testIssueId: string, externalRunId: string): Promise<EvidenceRecord | undefined> {
  const rows = await select(`SELECT ${EVIDENCE_COLUMNS} FROM tw_evidence WHERE test_issue_id = ? AND external_run_id = ?`, [
    testIssueId,
    externalRunId,
  ]);
  return rows[0] ? toEvidence(rows[0]) : undefined;
}

export async function listEvidenceForTests(testIssueIds: string[]): Promise<EvidenceRecord[]> {
  if (testIssueIds.length === 0) return [];
  const rows = await select(
    `SELECT ${EVIDENCE_COLUMNS} FROM tw_evidence WHERE test_issue_id IN (${marks(testIssueIds.length)}) ORDER BY run_at`,
    testIssueIds,
  );
  return rows.map(toEvidence);
}

export async function listEvidenceForLinks(linkIds: string[]): Promise<EvidenceRecord[]> {
  if (linkIds.length === 0) return [];
  const rows = await select(
    `SELECT ${EVIDENCE_COLUMNS} FROM tw_evidence WHERE link_id IN (${marks(linkIds.length)}) ORDER BY run_at`,
    linkIds,
  );
  return rows.map(toEvidence);
}

export async function setEvidenceCovers(evidenceId: string, covers: Record<string, number>): Promise<void> {
  await write('UPDATE tw_evidence SET covers = ? WHERE evidence_id = ?', [JSON.stringify(covers), evidenceId]);
}

export async function setEvidenceGraphStatus(evidenceId: string, status: GraphStatus, externalId: string | null): Promise<void> {
  await write('UPDATE tw_evidence SET graph_status = ?, graph_external_id = ? WHERE evidence_id = ?', [
    status,
    externalId,
    evidenceId,
  ]);
}

/** Runs waiting for Teamwork Graph, oldest first. Attestations and baselines are never published. */
export async function listEvidenceForGraph(statuses: GraphStatus[], limit = 500): Promise<EvidenceRecord[]> {
  if (statuses.length === 0) return [];
  const rows = await select(
    `SELECT ${EVIDENCE_COLUMNS} FROM tw_evidence WHERE kind = 'run' AND graph_status IN (${marks(statuses.length)}) ` +
      `ORDER BY recorded_at LIMIT ${limitOf(limit, 500, 1000)}`,
    statuses,
  );
  return rows.map(toEvidence);
}

export async function countEvidenceByGraphStatus(): Promise<Record<GraphStatus, number>> {
  const rows = await select("SELECT graph_status, COUNT(*) AS n FROM tw_evidence WHERE kind = 'run' GROUP BY graph_status", []);
  const counts: Record<GraphStatus, number> = { pending: 0, accepted: 0, rejected: 0, skipped: 0 };
  for (const r of rows) if (r.graph_status in counts) counts[r.graph_status as GraphStatus] = Number(r.n);
  return counts;
}

// ---------- tw_impact ----------

const IMPACT_COLUMNS =
  'change_id, issue_id, project_id, cone, cone_nodes, suspect_links, score, truncated, readiness_before, readiness_after, record_comment_id, created_at';

function toImpact(r: Row): ImpactRecord {
  return {
    changeId: r.change_id,
    issueId: String(r.issue_id),
    projectId: String(r.project_id),
    cone: json(r.cone, null),
    coneNodes: Number(r.cone_nodes),
    suspectLinks: Number(r.suspect_links),
    // DECIMAL comes back as a string.
    score: Number(r.score),
    truncated: Number(r.truncated) === 1,
    readinessBefore: r.readiness_before == null ? null : Number(r.readiness_before),
    readinessAfter: r.readiness_after == null ? null : Number(r.readiness_after),
    recordCommentId: r.record_comment_id ?? null,
    createdAt: isoRequired(r.created_at),
  };
}

/** One row per semantic change; a replayed event rewrites the same row. */
export async function upsertImpact(i: ImpactRecord): Promise<void> {
  await write(
    `INSERT INTO tw_impact (${IMPACT_COLUMNS}) VALUES (${marks(12)}) ON DUPLICATE KEY UPDATE ` +
      'cone = VALUES(cone), cone_nodes = VALUES(cone_nodes), suspect_links = VALUES(suspect_links), score = VALUES(score), ' +
      'truncated = VALUES(truncated), readiness_before = VALUES(readiness_before), readiness_after = VALUES(readiness_after)',
    [
      i.changeId,
      i.issueId,
      i.projectId,
      JSON.stringify(i.cone),
      i.coneNodes,
      i.suspectLinks,
      i.score,
      i.truncated ? 1 : 0,
      i.readinessBefore,
      i.readinessAfter,
      i.recordCommentId,
      dt(i.createdAt),
    ],
  );
}

export async function getImpact(changeId: string): Promise<ImpactRecord | undefined> {
  const rows = await select(`SELECT ${IMPACT_COLUMNS} FROM tw_impact WHERE change_id = ?`, [changeId]);
  return rows[0] ? toImpact(rows[0]) : undefined;
}

export async function listImpacts(changeIds: string[]): Promise<ImpactRecord[]> {
  const unique = [...new Set(changeIds)];
  if (unique.length === 0) return [];
  const rows = await select(`SELECT ${IMPACT_COLUMNS} FROM tw_impact WHERE change_id IN (${marks(unique.length)})`, unique);
  return rows.map(toImpact);
}

export async function setImpactComment(changeId: string, commentId: string): Promise<void> {
  await write('UPDATE tw_impact SET record_comment_id = ? WHERE change_id = ?', [commentId, changeId]);
}

// ---------- tw_audit (append-only: this module only inserts into it and reads it) ----------

const AUDIT_COLUMNS = 'audit_id, project_id, at, actor, action, target, detail';

function toAudit(r: Row): AuditRecord {
  return {
    auditId: r.audit_id,
    projectId: r.project_id == null ? null : String(r.project_id),
    at: isoRequired(r.at),
    actor: r.actor,
    action: r.action,
    target: r.target,
    detail: json(r.detail, {}),
  };
}

export async function appendAudit(entry: AuditRecord): Promise<void> {
  await write(`INSERT INTO tw_audit (${AUDIT_COLUMNS}) VALUES (${marks(7)})`, [
    entry.auditId,
    entry.projectId,
    dt(entry.at),
    entry.actor,
    entry.action,
    entry.target,
    JSON.stringify(entry.detail),
  ]);
}

export type AuditQuery = { action?: string; from?: string; to?: string; limit?: number };

/** Newest first. At most 5,000 rows, the export limit in the API spec. */
export async function listAudit(projectId: string, q: AuditQuery = {}): Promise<AuditRecord[]> {
  const where = ['project_id = ?'];
  const params: unknown[] = [projectId];
  if (q.action) {
    where.push('action = ?');
    params.push(q.action);
  }
  if (q.from) {
    where.push('at >= ?');
    params.push(dt(q.from));
  }
  if (q.to) {
    where.push('at <= ?');
    params.push(dt(q.to));
  }
  const rows = await select(
    `SELECT ${AUDIT_COLUMNS} FROM tw_audit WHERE ${where.join(' AND ')} ORDER BY at DESC, audit_id DESC LIMIT ${limitOf(q.limit, 100, 5000)}`,
    params,
  );
  return rows.map(toAudit);
}
