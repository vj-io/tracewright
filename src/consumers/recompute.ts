// Status: run locally
// Consumer of tw-recompute (900 s, one event at a time). The only writer of tw_link.state (ER-27).
// Idempotent and order-safe (ER-11): every issue is re-fetched from Jira as the app and compared by
// content hash, so a replayed or late event finds nothing new.
import * as sql from '../adapters/sql';
import type { ArtifactRecord, ChangeRecord, LinkRecord } from '../adapters/sql';
import { consumerJira, ISSUE_FIELDS, JiraError, JiraRateLimitError, textToAdf, type JiraIssue } from '../adapters/jira';
import { clearPending, getSettings, getTeamCache, setLastRecompute } from '../adapters/kvs';
import { pushGraphSync, pushRecompute, retryLater, type RecomputeEvent } from '../adapters/queue';
import {
  buildCone,
  buildContent,
  CONE_MAX_DEPTH,
  buildPlan,
  classify,
  computeReadiness,
  contentHash,
  effectiveSeverity,
  inferLink,
  kindOf,
  latestSemanticChange,
  linkState,
  ownSeverity,
  renderImpactRecord,
  stampCovers,
  stampLink,
} from '../engine';
import { newId } from '../lib/ids';
import { toIso } from '../lib/time';
import { engineArtifact, engineChange, engineEvidence, engineLink, linkText, loadProjectGraph, type StoredCone } from '../lib/ledger';
import type { Settings } from '../shared/types';
import { runSeed } from '../seed/seeder';

export async function recompute(event: { body?: unknown }) {
  const body = event.body as RecomputeEvent | undefined;
  try {
    switch (body?.type) {
      case 'issue':
        await syncIssue(body.issueId, { actor: body.actorAccountId });
        break;
      case 'link':
        await syncLink(body);
        break;
      case 'evidence':
        await processEvidence(body.evidenceId);
        break;
      case 'resync':
        await resyncPage(body.projectId, body.nextPageToken);
        break;
      case 'seed':
        await runSeed(body.jobId);
        break;
      default:
        return void console.warn('Ignored a recompute event of unknown type');
    }
    // Read by the Setup page's Health card.
    await setLastRecompute(nowIso());
  } catch (error) {
    // Jira 429 or 5xx: hand the event back to the queue with the delay (architecture 8).
    if (error instanceof JiraRateLimitError) return retryLater(error.retryAfterSeconds);
    if (error instanceof JiraError && error.status >= 500) return retryLater(30);
    throw error;
  }
}

const nowIso = () => toIso(new Date());

async function audit(projectId: string | null, actor: string, action: string, target: string, detail: Record<string, unknown>) {
  await sql.appendAudit({ auditId: newId(), projectId, at: nowIso(), actor, action, target, detail });
}

// ---------- issues ----------

type SyncOptions = { actor?: string; prefetched?: JiraIssue };

/** Brings one issue, its links and their states up to date with Jira (architecture 3.1). */
export async function syncIssue(issueId: string, opts: SyncOptions = {}): Promise<void> {
  const [settings, existing] = await Promise.all([getSettings(), sql.getArtifact(issueId)]);
  const issue = opts.prefetched ?? (await consumerJira.getIssue(issueId));
  const fields = issue?.fields;
  const kind = fields ? kindOf({ labels: fields.labels ?? [], issueTypeName: fields.issuetype?.name }, settings) : undefined;

  if (!issue || !fields || !kind?.kind) {
    // Deleted in Jira, or no longer a trace item: keep the row, drop its links.
    if (existing && !existing.deleted) await retire(existing);
    await clearPending(issueId);
    return;
  }

  const now = nowIso();
  const content = buildContent(fields.summary ?? '', fields.description);
  // An escalation raises the revision through its change row (escalateChange), so the revision is
  // the highest a change reached; the resolver never writes tw_artifact.
  const changes = existing ? await sql.listChangesByIssue(issueId) : [];
  const revision = Math.max(existing?.revision ?? 1, ...changes.map((c) => c.toRevision));
  const next: ArtifactRecord = {
    issueId: String(issue.id),
    issueKey: issue.key,
    projectId: String(fields.project.id),
    projectKey: fields.project.key,
    kind: kind.kind,
    title: String(fields.summary ?? '').slice(0, 512),
    severity: ownSeverity(fields.labels ?? [], settings.severityLabels),
    effSeverity: existing?.effSeverity ?? 1,
    contentText: content,
    contentHash: contentHash(content),
    revision,
    ownerAccountId: personOf(fields.assignee) ?? personOf(fields.reporter) ?? null,
    fixVersions: (fields.fixVersions ?? []).map((v: { name: string }) => v.name),
    deleted: false,
    createdAt: existing?.createdAt ?? now,
    // Jira's own time: the change time below and the hourly sweep compare against it.
    updatedAt: Number.isFinite(Date.parse(fields.updated)) ? toIso(new Date(fields.updated)) : now,
  };

  let graphChanged = !existing || existing.deleted || existing.kind !== next.kind || existing.severity !== next.severity;
  if (!existing) {
    await sql.upsertArtifact(next);
    await audit(next.projectId, 'app', 'ARTIFACT_REGISTERED', next.issueKey, {
      kind: next.kind,
      revision: 1,
      ...(kind.conflict ? { kindConflict: true } : {}),
    });
  } else if (existing.contentHash === next.contentHash) {
    await sql.upsertArtifact(next);
  } else {
    await recordChange(existing, next, changes[0], settings, opts.actor);
  }

  // A semantic change (or an escalation) without its impact row yet: readiness before is read
  // from the cached states, so it must be taken before the links are re-evaluated.
  const pendingImpact = await semanticChangeWithoutImpact(next.issueId);
  const before = pendingImpact ? await readinessPercent(next) : null;

  if (await reconcileLinks(next, issue)) graphChanged = true;
  await evaluateLinks(await sql.listLinksForIssue(next.issueId));
  if (graphChanged) await refreshEffSeverity(next.projectId);
  if (pendingImpact) await storeImpact(pendingImpact, before);
  await postImpactRecord(next.issueId, settings);
  await clearPending(issueId);
}

/**
 * The account that owns an item for the plan's owner rule. The app's own account (the reporter of
 * everything the seeder creates) is nobody to send work to, so the rule falls through to the lead.
 */
function personOf(user: { accountId?: string; accountType?: string } | null | undefined): string | undefined {
  return user?.accountId && user.accountType !== 'app' ? user.accountId : undefined;
}

async function recordChange(existing: ArtifactRecord, next: ArtifactRecord, latest: ChangeRecord | undefined, settings: Settings, actor?: string) {
  // Repair after a crash between the two writes below: the change row exists, the artifact does not show it.
  if (latest && latest.afterHash === next.contentHash) {
    await sql.upsertArtifact(next);
    return;
  }
  const { classification, reasons } = classify(existing.contentText, next.contentText, {
    protectedTerms: settings.protectedTerms[next.projectKey] ?? [],
  });
  const semantic = classification === 'semantic';
  const actorId = actor ?? (await consumerJira.latestChangelogAuthor(existing.issueId).catch(() => undefined)) ?? null;
  const change: ChangeRecord = {
    changeId: newId(),
    issueId: existing.issueId,
    projectId: next.projectId,
    fromRevision: next.revision,
    toRevision: next.revision + (semantic ? 1 : 0),
    beforeHash: existing.contentHash,
    afterHash: next.contentHash,
    beforeText: existing.contentText,
    afterText: next.contentText,
    classification,
    reasons,
    actorAccountId: actorId,
    escalatedBy: null,
    escalationReason: null,
    escalatedAt: null,
    createdAt: next.updatedAt,
  };
  await sql.insertChange(change);
  next.revision = change.toRevision;
  await sql.upsertArtifact(next);
  await audit(next.projectId, actorId ?? 'app', semantic ? 'CHANGE_SEMANTIC' : 'CHANGE_EDITORIAL', change.changeId, {
    issueKey: next.issueKey,
    fromRevision: change.fromRevision,
    toRevision: change.toRevision,
    reasons,
    ...reasons[0], // rule, before, after of the first hit, for the Audit tab's sentence
  });
}

async function retire(artifact: ArtifactRecord) {
  await sql.markArtifactDeleted(artifact.issueId, nowIso());
  for (const link of await sql.listLinksForIssue(artifact.issueId)) await removeLink(link);
  await refreshEffSeverity(artifact.projectId);
}

// ---------- links ----------

type JiraLinkEnds = { id: string; sourceIssueId: string; destinationIssueId: string };

/**
 * Jira lists every link of an issue with the other end under `outwardIssue` or `inwardIssue`. The
 * source issue (the one the type's outward phrase belongs to, "source blocks destination") lists the
 * destination as `outwardIssue`; the destination lists the source as `inwardIssue`. The seeder checks
 * this reading on the first link it creates and logs a warning when the site disagrees (docs/spikes.md).
 */
export function jiraLinksOf(issue: JiraIssue): JiraLinkEnds[] {
  return (issue.fields.issuelinks ?? []).flatMap((l: { id: string; inwardIssue?: { id: string }; outwardIssue?: { id: string } }) => {
    if (l.outwardIssue) return [{ id: String(l.id), sourceIssueId: String(issue.id), destinationIssueId: String(l.outwardIssue.id) }];
    if (l.inwardIssue) return [{ id: String(l.id), sourceIssueId: String(l.inwardIssue.id), destinationIssueId: String(issue.id) }];
    return [];
  });
}

/** Adds, updates and removes this issue's trace links so they match Jira. True when any changed. */
async function reconcileLinks(self: ArtifactRecord, issue: JiraIssue): Promise<boolean> {
  const now = nowIso();
  const jiraLinks = jiraLinksOf(issue);
  const stored = new Map((await sql.listLinksForIssue(self.issueId)).map((l) => [l.linkId, l]));
  const otherIds = jiraLinks.map((l) => (l.sourceIssueId === self.issueId ? l.destinationIssueId : l.sourceIssueId));
  const byId = new Map<string, ArtifactRecord>([[self.issueId, self]]);
  for (const a of await sql.getArtifacts(otherIds)) if (!a.deleted) byId.set(a.issueId, a);

  let changed = false;
  const seen = new Set<string>();
  for (const jl of jiraLinks) {
    const link = inferLink(jl, (id) => byId.get(id)?.kind ?? null);
    if (!link) continue;
    seen.add(link.id);
    const old = stored.get(link.id);
    if (old && old.fromIssueId === link.from && old.toIssueId === link.to && old.linkType === link.type) continue;
    const dependent = byId.get(link.from)!;
    const other = byId.get(link.to)!;
    // A link first seen after either end changed meaning claims the new text, so it must earn its proof: a design link
    // gets no baseline and waits for a confirmation (which the independence rule checks), and a test link counts from
    // when its test was first seen. Deleting and re-creating a link in Jira then re-proves nothing.
    const afterChange = !old && (dependent.revision > 1 || other.revision > 1);
    const firstSeen = dependent.createdAt > other.createdAt ? dependent.createdAt : other.createdAt;
    await sql.upsertLink({
      linkId: link.id,
      projectId: dependent.projectId,
      fromIssueId: link.from,
      toIssueId: link.to,
      linkType: link.type,
      state: old?.state ?? 'unproven',
      suspectChangeId: old?.suspectChangeId ?? null,
      provenByEvidenceId: old?.provenByEvidenceId ?? null,
      provenAt: old?.provenAt ?? null,
      taskIssueKey: old?.taskIssueKey ?? null,
      taskForChangeId: old?.taskForChangeId ?? null,
      createdAt: old?.createdAt ?? (afterChange && link.type === 'verifies' ? firstSeen : now),
      updatedAt: now,
    });
    changed = true;
    if (old) continue;
    const ends = { from: dependent.issueKey, to: other.issueKey };
    // A design link is proven from the moment it is first seen (engine spec 6), unless an end has already changed.
    let baselineEvidenceId: string | undefined;
    if (link.type !== 'verifies' && !afterChange) {
      const evidenceId = (baselineEvidenceId = newId());
      const covers = stampLink(link, (id) => byId.get(id)!.revision);
      await sql.insertEvidence({
        evidenceId,
        projectId: dependent.projectId,
        kind: 'baseline',
        testIssueId: null,
        linkId: link.id,
        result: 'pass',
        source: 'manual',
        externalRunId: null,
        reportUrl: null,
        summary: 'Baseline taken when Tracewright first saw this link.',
        covers,
        actorAccountId: null,
        runAt: now,
        recordedAt: now,
        graphStatus: 'skipped',
        graphExternalId: null,
      });
    }
    await audit(dependent.projectId, 'app', 'LINK_ADDED', link.id, {
      link: linkText(ends.from, link.type, ends.to),
      type: link.type,
      ...ends,
      ...(baselineEvidenceId ? { baselineEvidenceId } : {}),
    });
  }
  for (const old of stored.values()) {
    if (seen.has(old.linkId)) continue;
    await removeLink(old);
    changed = true;
  }
  return changed;
}

async function removeLink(link: LinkRecord) {
  await sql.deleteLink(link.linkId);
  // Deleted rows keep their keys, so a removed link still reads in keys.
  const keys = new Map((await sql.getArtifacts([link.fromIssueId, link.toIssueId])).map((a) => [a.issueId, a.issueKey]));
  const from = keys.get(link.fromIssueId) ?? link.fromIssueId;
  const to = keys.get(link.toIssueId) ?? link.toIssueId;
  await audit(link.projectId, 'app', 'LINK_REMOVED', link.linkId, { link: linkText(from, link.linkType, to), type: link.linkType, from, to });
}

async function syncLink(body: Extract<RecomputeEvent, { type: 'link' }>) {
  const ends = new Set([body.sourceIssueId, body.destinationIssueId].filter((id): id is string => !!id));
  if (ends.size === 0) {
    const stored = await sql.getLink(body.linkId);
    if (stored) [stored.fromIssueId, stored.toIssueId].forEach((id) => ends.add(id));
  }
  for (const issueId of ends) await syncIssue(issueId);
}

/** Recomputes link states from revisions and evidence and refreshes the cache columns that changed. */
export async function evaluateLinks(links: LinkRecord[]): Promise<void> {
  if (links.length === 0) return;
  const ids = [...new Set(links.flatMap((l) => [l.fromIssueId, l.toIssueId]))];
  const tests = [...new Set(links.filter((l) => l.linkType === 'verifies').map((l) => l.fromIssueId))];
  const [artifacts, changes, runs, linkEvidence] = await Promise.all([
    sql.getArtifacts(ids),
    sql.listChangesForIssues(ids),
    sql.listEvidenceForTests(tests),
    sql.listEvidenceForLinks(links.map((l) => l.linkId)),
  ]);
  const revision = new Map(artifacts.map((a) => [a.issueId, a.revision]));
  const keyOf = new Map(artifacts.map((a) => [a.issueId, a.issueKey]));
  const ctx = {
    revisionOf: (id: string) => revision.get(id) ?? 1,
    evidence: [...new Map([...runs, ...linkEvidence].map((e) => [e.evidenceId, engineEvidence(e)])).values()],
    changes: changes.map(engineChange),
  };
  for (const link of links) {
    const result = linkState(engineLink(link), ctx);
    const next = {
      state: result.state,
      suspectChangeId: result.suspectChangeId ?? null,
      provenByEvidenceId: result.provenBy?.id ?? null,
      provenAt: result.provenBy?.runAt ?? null,
    };
    const same =
      link.state === next.state &&
      link.suspectChangeId === next.suspectChangeId &&
      link.provenByEvidenceId === next.provenByEvidenceId &&
      link.provenAt === next.provenAt;
    if (same) continue;
    await sql.setLinkState(link.linkId, next, nowIso());
    if (link.state !== next.state) {
      await audit(link.projectId, 'app', 'LINK_STATE_CHANGED', link.linkId, {
        link: linkText(keyOf.get(link.fromIssueId) ?? link.fromIssueId, link.linkType, keyOf.get(link.toIssueId) ?? link.toIssueId),
        from: link.state,
        to: next.state,
        ...(next.provenByEvidenceId ? { evidenceId: next.provenByEvidenceId } : {}),
        ...(next.suspectChangeId ? { changeId: next.suspectChangeId } : {}),
      });
    }
  }
}

/** Stores eff_severity (engine spec 2.3) where it moved. */
async function refreshEffSeverity(projectId: string) {
  const graph = await loadProjectGraph(projectId);
  const eff = effectiveSeverity(graph.artifacts.map(engineArtifact), graph.links.map(engineLink));
  for (const a of graph.artifacts) {
    const value = eff.get(a.issueId) ?? 1;
    if (value !== a.effSeverity) await sql.upsertArtifact({ ...a, effSeverity: value });
  }
}

// ---------- evidence ----------

/** The `evidence` event. Idempotent: a run whose covers already hold its test is only re-evaluated, which changes nothing. */
export async function processEvidence(evidenceId: string) {
  const evidence = await sql.getEvidence(evidenceId);
  if (!evidence) return;
  if (evidence.kind === 'run' && evidence.testIssueId) {
    const test = evidence.testIssueId;
    const links = (await sql.listLinksForIssue(test)).filter((l) => l.linkType === 'verifies' && l.fromIssueId === test);
    if (!Object.hasOwn(evidence.covers, test)) {
      // Revisions the test was written for, so neither a late report nor a re-run of a test nobody updated
      // proves new text (engine spec 6). Revisions the bench declared are kept as sent; only the test's own entry is added.
      const targets = Object.keys(evidence.covers).length === 0 ? links.map((l) => ({ id: l.toIssueId, linkedAt: l.createdAt })) : [];
      const [settings, changeRows] = await Promise.all([getSettings(), sql.listChangesForIssues([test, ...targets.map((t) => t.id)])]);
      const changes = changeRows.map(engineChange);
      const covers = stampCovers(test, targets, evidence.runAt, changes, settings.independenceRule);
      await sql.setEvidenceCovers(evidenceId, { ...covers, ...evidence.covers });
    }
    await evaluateLinks(links);
    if (evidence.graphStatus === 'pending') await pushGraphSync({ type: 'evidence' });
    return;
  }
  if (evidence.linkId) {
    const link = await sql.getLink(evidence.linkId);
    if (!link) return;
    await evaluateLinks([link]);
    await clearPending(link.fromIssueId);
    await clearPending(link.toIssueId);
  }
}

// ---------- impact ----------

async function semanticChangeWithoutImpact(issueId: string): Promise<ChangeRecord | undefined> {
  const changes = await sql.listChangesByIssue(issueId);
  const latest = latestSemanticChange(issueId, changes.map(engineChange));
  if (!latest || (await sql.getImpact(latest.id))) return undefined;
  return changes.find((c) => c.changeId === latest.id);
}

/** Readiness of the item's first fix version, or of its project when it has none. */
async function readinessPercent(artifact: ArtifactRecord): Promise<number | null> {
  const graph = await loadProjectGraph(artifact.projectId);
  const scope = { projectId: artifact.projectId, ...(artifact.fixVersions[0] ? { fixVersion: artifact.fixVersions[0] } : {}) };
  return computeReadiness(scope, graph.artifacts.map(engineArtifact), graph.links.map(engineLink), graph.states, graph.effSev).percent;
}

async function storeImpact(change: ChangeRecord, readinessBefore: number | null) {
  const artifact = (await sql.getArtifact(change.issueId))!;
  const graph = await loadProjectGraph(artifact.projectId);
  const cone = buildCone(artifact.issueId, graph.artifacts.map(engineArtifact), graph.links.map(engineLink), graph.states, graph.effSev);
  // totalNodes: items reached before the 300-node cap, origin not counted.
  const totalNodes = cone.truncated ? reachedCount(cone.originId, graph.links.map(engineLink)) : cone.nodes.length;
  const stored: StoredCone = { ...cone, totalNodes };
  const touchesOrigin = (e: { from: string; to: string }) => e.from === cone.originId || e.to === cone.originId;
  await sql.upsertImpact({
    changeId: change.changeId,
    issueId: change.issueId,
    projectId: artifact.projectId,
    cone: stored,
    coneNodes: totalNodes,
    suspectLinks: cone.edges.filter((e) => e.state === 'suspect' && touchesOrigin(e)).length,
    score: cone.score,
    truncated: cone.truncated,
    readinessBefore,
    readinessAfter: await readinessPercent(artifact),
    recordCommentId: null,
    createdAt: nowIso(),
  });
}

/** Posts the change impact record for the latest semantic change once (record_comment_id guards it). */
async function postImpactRecord(issueId: string, settings: Settings) {
  if (!settings.postImpactRecord) return;
  const changes = await sql.listChangesByIssue(issueId);
  const latest = latestSemanticChange(issueId, changes.map(engineChange));
  const impact = latest && (await sql.getImpact(latest.id));
  if (!latest || !impact || impact.recordCommentId) return;
  const change = changes.find((c) => c.changeId === latest.id)!;

  const graph = await loadProjectGraph(impact.projectId);
  const artifacts = graph.artifacts.map(engineArtifact);
  const projectKey = graph.byId.get(issueId)?.projectKey ?? '';
  const graphChanges = (await sql.listChangesForIssues(graph.artifacts.map((a) => a.issueId))).map(engineChange);
  const team = await getTeamCache(impact.projectId, new Date());
  const lead = await consumerJira.getProject(projectKey).catch(() => undefined);
  const plan = buildPlan({
    links: graph.links.filter((l) => l.suspectChangeId === change.changeId).map(engineLink),
    states: graph.states,
    artifacts,
    effSev: graph.effSev,
    changes: graphChanges,
    reviewers: team?.context.members.map((m) => m.accountId) ?? [],
    projectLeadId: lead?.lead?.accountId,
  });
  const accountIds = [...plan.flatMap((p) => (p.owner ? [p.owner.accountId] : [])), ...(change.escalatedBy ? [change.escalatedBy] : [])];
  const names = new Map(
    (await consumerJira.getUsers(accountIds).catch(() => [])).map((u) => [u.accountId, u.displayName] as const),
  );
  const at = nowIso();
  const text = renderImpactRecord({
    change: latest,
    reasons: change.reasons,
    artifacts,
    cone: impact.cone as StoredCone,
    readinessBefore: impact.readinessBefore,
    readinessAfter: impact.readinessAfter,
    plan,
    at,
    displayName: (id) => names.get(id),
  });
  const comment = await consumerJira.addComment(issueId, textToAdf(text, { firstLineHeading: true }));
  await sql.setImpactComment(change.changeId, comment.id);
  await audit(impact.projectId, 'app', 'IMPACT_RECORD_POSTED', graph.byId.get(issueId)?.issueKey ?? issueId, {
    changeId: change.changeId,
    commentId: comment.id,
    suspectLinks: impact.suspectLinks,
  });
}

/** Items the cone's two walks reach (engine spec 8: up and down apart, depth 4), before the display cap. */
function reachedCount(originId: string, links: { from: string; to: string }[]): number {
  const reached = new Set<string>();
  for (const [here, there] of [['from', 'to'], ['to', 'from']] as const) {
    const next = new Map<string, string[]>();
    for (const l of links) next.set(l[here], [...(next.get(l[here]) ?? []), l[there]]);
    const seen = new Set([originId]);
    let frontier = [originId];
    for (let depth = 1; depth <= CONE_MAX_DEPTH && frontier.length > 0; depth++) {
      const step: string[] = [];
      for (const id of frontier) for (const n of next.get(id) ?? []) if (!seen.has(n)) (seen.add(n), step.push(n));
      frontier = step;
    }
    for (const id of seen) if (id !== originId) reached.add(id);
  }
  return reached.size;
}

// ---------- resync ----------

export const RESYNC_PAGE_SIZE = 100;

/** One page of a project re-index; the next page goes back to the queue (architecture 7). */
async function resyncPage(projectId: string, nextPageToken?: string) {
  if (!/^\d+$/.test(projectId)) return; // project ids are numeric; anything else never reaches JQL
  const page = await consumerJira.searchJql({
    jql: `project = ${projectId} ORDER BY key ASC`,
    fields: ISSUE_FIELDS,
    maxResults: RESYNC_PAGE_SIZE,
    nextPageToken,
  });
  for (const issue of page.issues) await syncIssue(String(issue.id), { prefetched: issue });
  if (!page.isLast && page.nextPageToken) {
    await pushRecompute([{ type: 'resync', projectId, nextPageToken: page.nextPageToken }]);
  }
}
