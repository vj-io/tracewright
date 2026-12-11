// Status: run locally
// Stored rows as engine data, and the stored project graph the engine and the views read.
import type { Artifact, Change, Evidence, ImpactCone, Link } from '../engine';
import * as sql from '../adapters/sql';
import type { ArtifactRecord, ChangeRecord, EvidenceRecord, LinkRecord } from '../adapters/sql';
import type { LinkState, Severity } from '../shared/types';

export function engineArtifact(a: ArtifactRecord): Artifact {
  return {
    id: a.issueId,
    key: a.issueKey,
    kind: a.kind,
    projectId: a.projectId,
    revision: a.revision,
    severity: a.severity,
    fixVersions: a.fixVersions,
    deleted: a.deleted,
    ...(a.ownerAccountId ? { ownerId: a.ownerAccountId } : {}),
  };
}

export const engineLink = (l: LinkRecord): Link => ({ id: l.linkId, from: l.fromIssueId, to: l.toIssueId, type: l.linkType });

export function engineChange(c: ChangeRecord): Change {
  return {
    id: c.changeId,
    artifactId: c.issueId,
    classification: c.classification,
    fromRevision: c.fromRevision,
    toRevision: c.toRevision,
    createdAt: c.createdAt,
    reasons: c.reasons, // the plan ranks a reworded-only change low from these
    ...(c.actorAccountId ? { actorId: c.actorAccountId } : {}),
    ...(c.escalatedAt ? { escalatedAt: c.escalatedAt } : {}),
    ...(c.escalatedBy ? { escalatedBy: c.escalatedBy } : {}),
    ...(c.escalationReason ? { escalationReason: c.escalationReason } : {}),
  };
}

export function engineEvidence(e: EvidenceRecord): Evidence {
  return {
    id: e.evidenceId,
    kind: e.kind,
    result: e.result,
    covers: e.covers,
    runAt: e.runAt,
    recordedAt: e.recordedAt,
    ...(e.testIssueId ? { testId: e.testIssueId } : {}),
    ...(e.linkId ? { linkId: e.linkId } : {}),
    ...(e.actorAccountId ? { actorId: e.actorAccountId } : {}),
  };
}

/** A link in words for the audit log, with issue keys: "VENT-10 derives VENT-8". */
export const linkText = (fromKey: string, type: string, toKey: string) => `${fromKey} ${type} ${toKey}`;

/**
 * The cone as stored in tw_impact.cone: the engine's result, by issue id. Views turn it into the
 * API type Cone at read time, with current titles, revisions and link states and the origin first.
 */
export type StoredCone = ImpactCone & { totalNodes?: number };

export type ProjectGraph = {
  projectId: string;
  /** Live artifacts of the project, plus the far ends of links that come from other projects. */
  artifacts: ArtifactRecord[];
  byId: Map<string, ArtifactRecord>;
  /** Links whose two ends are live. */
  links: LinkRecord[];
  /** The cached states in tw_link (written by recompute only). */
  states: Map<string, LinkState>;
  /** The stored eff_severity column. */
  effSev: Map<string, Severity>;
};

/** Everything readiness, the cone and the plan need for one project, from SQL only. */
export async function loadProjectGraph(projectId: string): Promise<ProjectGraph> {
  const [own, links] = await Promise.all([sql.listArtifacts(projectId), sql.listLinksTouchingProject(projectId)]);
  const byId = new Map(own.map((a) => [a.issueId, a]));
  const missing = links.flatMap((l) => [l.fromIssueId, l.toIssueId]).filter((id) => !byId.has(id));
  for (const a of await sql.getArtifacts(missing)) if (!a.deleted) byId.set(a.issueId, a);
  const live = links.filter((l) => byId.has(l.fromIssueId) && byId.has(l.toIssueId));
  const artifacts = [...byId.values()];
  return {
    projectId,
    artifacts,
    byId,
    links: live,
    states: new Map(live.map((l) => [l.linkId, l.state])),
    effSev: new Map(artifacts.map((a) => [a.issueId, a.effSeverity])),
  };
}
