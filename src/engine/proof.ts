// Status: run locally
// Engine spec sections 5, 6 and 7: revisions, evidence coverage, proof state, independence.
// A link's state is a pure function of revisions and evidence; nothing here sets it by hand.
import type { Change, Covers, Evidence, Link, LinkState } from './types';

// Times are ISO 8601 UTC. SQL DATETIME values arrive without a zone; read them as UTC rather
// than local time, which would silently reorder events.
function toMillis(time: string): number {
  const ms = Date.parse(/(?:z|[+-]\d\d:?\d\d)$/i.test(time) ? time : `${time}Z`);
  if (Number.isNaN(ms)) throw new Error(`Invalid time: ${time}`);
  return ms;
}

const isSemantic = (c: Change) => c.toRevision > c.fromRevision;
const effectiveAt = (c: Change) => toMillis(c.escalatedAt ?? c.createdAt);

// Later effective time first; ties broken by higher revision, then id.
const byLatest = (a: Change, b: Change) =>
  effectiveAt(b) - effectiveAt(a) || b.toRevision - a.toRevision || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/** Latest semantic change (or escalation) on an artifact, optionally effective at or before a time. */
export function latestSemanticChange(artifactId: string, changes: Change[], at?: string): Change | undefined {
  const limit = at === undefined ? Infinity : toMillis(at);
  return changes
    .filter((c) => c.artifactId === artifactId && isSemantic(c) && effectiveAt(c) <= limit)
    .sort(byLatest)[0];
}

/** Revision of an artifact at a time: to_revision of the latest semantic change effective by then, else 1 (spec 5). */
export function revisionAt(artifactId: string, time: string, changes: Change[]): number {
  return latestSemanticChange(artifactId, changes, time)?.toRevision ?? 1;
}

/**
 * Covers for a run that declared none (spec 6). The test is stamped at its revision at run time. Each item it verifies
 * is stamped at the revision the test was last written for: the item's revision at the later of the link's creation
 * and the test's latest semantic change, and never later than the run. So a late report never proves new text, and a
 * re-run of a test nobody updated after the item changed does not prove the item's new revision.
 */
export function stampCovers(testId: string, targets: { id: string; linkedAt: string }[], runAt: string, changes: Change[]): Covers {
  const run = toMillis(runAt);
  const testChange = latestSemanticChange(testId, changes, runAt);
  const written = testChange ? effectiveAt(testChange) : -Infinity;
  const covers: Covers = { [testId]: revisionAt(testId, runAt, changes) };
  for (const t of targets) {
    const basis = Math.min(run, Math.max(toMillis(t.linkedAt), written));
    covers[t.id] = revisionAt(t.id, new Date(basis).toISOString(), changes);
  }
  return covers;
}

/** Covers for an attestation or baseline: both ends of the link at their current revisions (spec 6). */
export function stampLink(link: Link, revisionOf: (artifactId: string) => number): Covers {
  return { [link.from]: revisionOf(link.from), [link.to]: revisionOf(link.to) };
}

export type LinkStateResult = { state: LinkState; provenBy?: Evidence; suspectChangeId?: string };

function isCandidate(link: Link, e: Evidence): boolean {
  if (e.kind === 'attestation') return e.linkId === link.id;
  if (link.type === 'verifies') return e.kind === 'run' && e.testId === link.from && Object.hasOwn(e.covers, link.to);
  return e.kind === 'baseline' && e.linkId === link.id;
}

// Latest by run time, then record time, then id so equal times still give one answer.
const evidenceOrder = (a: Evidence, b: Evidence) =>
  toMillis(a.runAt) - toMillis(b.runAt) || toMillis(a.recordedAt) - toMillis(b.recordedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Proof state of a link from current revisions and evidence (spec 7); `suspectChangeId` = the change the evidence predates. */
export function linkState(
  link: Link,
  ctx: { revisionOf: (artifactId: string) => number; evidence: Evidence[]; changes: Change[] },
): LinkStateResult {
  const candidates = ctx.evidence.filter((e) => isCandidate(link, e));
  if (!candidates.length) return { state: 'unproven' };
  const latest = candidates.reduce((a, b) => (evidenceOrder(a, b) >= 0 ? a : b));
  // The spec reads `result` for verifies links only; a failing confirmation never proves a design link either.
  if (latest.result === 'fail') return { state: 'failed' };
  const stale = [link.from, link.to].filter((id) => latest.covers[id] !== ctx.revisionOf(id));
  if (!stale.length) return { state: 'proven', provenBy: latest };
  const cause = ctx.changes
    .filter((c) => stale.includes(c.artifactId) && isSemantic(c) && c.toRevision > (latest.covers[c.artifactId] ?? 0))
    .sort(byLatest)[0];
  return cause ? { state: 'suspect', suspectChangeId: cause.id } : { state: 'suspect' };
}

export type IndependenceResult =
  | { allowed: true; waivedChangeId?: string }
  | { allowed: false; code: 'INDEPENDENCE_VIOLATION'; changeId: string };

/** The latest semantic change on each end of a link, latest first (zero to two changes). */
export function latestChangesOnLink(link: Link, changes: Change[]): Change[] {
  return [link.from, link.to]
    .map((id) => latestSemanticChange(id, changes))
    .filter((c): c is Change => c !== undefined)
    .sort(byLatest);
}

/** Refuse an attestation by the author of the latest semantic change on either end (spec 6); `ruleOn` is the setting. */
export function checkIndependence(link: Link, actorId: string, changes: Change[], ruleOn: boolean): IndependenceResult {
  const own = latestChangesOnLink(link, changes).find((c) => c.actorId === actorId);
  if (!own) return { allowed: true };
  if (!ruleOn) return { allowed: true, waivedChangeId: own.id };
  return { allowed: false, code: 'INDEPENDENCE_VIOLATION', changeId: own.id };
}

/** Escalate an editorial change to semantic from `at` (spec 4.4); null when it is already semantic or escalated. */
export function escalate(
  change: Change,
  currentRevision: number,
  escalation: { by: string; reason: string; at: string },
): Change | null {
  if (change.classification === 'semantic' || isSemantic(change) || change.escalatedAt) return null;
  // current + 1 rather than from + 1: the same when the latest change is escalated, and still a
  // rise when later semantic changes have moved the revision on.
  return {
    ...change,
    classification: 'semantic',
    toRevision: currentRevision + 1,
    escalatedAt: escalation.at,
    escalatedBy: escalation.by,
    escalationReason: escalation.reason,
  };
}
