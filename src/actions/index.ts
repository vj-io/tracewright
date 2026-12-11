// Status: run locally
// The seven Rovo actions (API spec 3). Each reads stored state, filters it as the calling user, never
// calls Teamwork Graph (ER-04) and answers { summary, ...data, computedAt, hiddenCount } without throwing.
// Inputs arrive as payload.<input>; payload.context carries the product context (docs/spikes.md).
import { getSchemaVersion, getSettings } from '../adapters/kvs';
import * as sql from '../adapters/sql';
import type { ChangeRisk, RuleHit } from '../shared/types';
import { buildCone, buildContent, changeRisk, classify, latestSemanticChange } from '../engine';
import { AppError } from '../lib/envelope';
import { engineArtifact, engineChange, engineLink, loadProjectGraph } from '../lib/ledger';
import { createReverificationTasks, jiraProject, loadRelease, planView, readinessView } from '../lib/release';
import { toIso } from '../lib/time';
import { changeSummary, coneIds, coneView, displayNames, linkContext, linkView, siteUrl, viewerFor } from '../lib/views';
import { SCHEMA_VERSION } from '../migrations';

type ActionPayload = Record<string, unknown> & {
  context?: { accountId?: string; siteUrl?: string; jira?: { issueKey?: string; projectKey?: string } };
};
type ActionContext = { principal?: { accountId?: string } } | undefined;
type Input = {
  issueKey?: string;
  projectKey?: string;
  fixVersion?: string;
  proposedSummary?: string;
  proposedDescription?: string;
  accountId?: string;
  siteUrl?: string;
};
type Answer = { summary: string; hiddenCount?: number } & Record<string, unknown>;

const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);

function readInput(payload: ActionPayload | undefined, context: ActionContext): Input {
  const p = payload ?? {};
  const issueKey = str(p.issueKey) ?? str(p.context?.jira?.issueKey);
  return {
    issueKey,
    // A key like VENT-8 names its project, so an agent may give the issue alone.
    projectKey: str(p.projectKey) ?? str(p.context?.jira?.projectKey) ?? issueKey?.replace(/-\d+$/, ''),
    fixVersion: str(p.fixVersion),
    proposedSummary: str(p.proposedSummary),
    proposedDescription: str(p.proposedDescription),
    accountId: str(p.context?.accountId) ?? str(context?.principal?.accountId),
    siteUrl: str(p.context?.siteUrl),
  };
}

function required(value: string | undefined, field: string): string {
  if (!value) throw new AppError('VALIDATION', `Give the ${field}.`);
  return value;
}

function action(run: (input: Input) => Promise<Answer>) {
  return async (payload?: ActionPayload, context?: ActionContext): Promise<Answer & { computedAt: string; hiddenCount: number }> => {
    const computedAt = toIso(new Date());
    try {
      const version = await getSchemaVersion();
      if (version === null || version < SCHEMA_VERSION) {
        return { summary: 'Tracewright is still setting up on this site. Try again in a minute.', error: 'SETUP_PENDING', computedAt, hiddenCount: 0 };
      }
      const { summary, hiddenCount, ...data } = await run(readInput(payload, context));
      return { summary, ...data, computedAt, hiddenCount: hiddenCount ?? 0 };
    } catch (error) {
      if (!(error instanceof AppError)) console.error('Action failed', error);
      const summary = error instanceof AppError ? error.message : 'Tracewright could not answer just now. Try again in a moment.';
      return { summary, error: error instanceof AppError ? error.code : 'INTERNAL', computedAt, hiddenCount: 0 };
    }
  };
}

// ---------- sentences ----------

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function list(parts: string[]): string {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

const scopeName = (projectKey: string, fixVersion?: string) => (fixVersion ? `Release ${fixVersion} of ${projectKey}` : `Project ${projectKey}`);

function openParts(counts: { suspect: number; failed: number; unproven: number }, gaps: number): string[] {
  return [
    [counts.suspect, count(counts.suspect, 'suspect link')],
    [counts.failed, count(counts.failed, 'failed link')],
    [counts.unproven - gaps, count(counts.unproven - gaps, 'unproven link')],
    [gaps, count(gaps, 'coverage gap')],
  ].flatMap(([n, text]) => ((n as number) > 0 ? [text as string] : []));
}

const riskWords = (risk: ChangeRisk | undefined) => (risk === 'low' ? ', words changed only, no number, unit, limit or protected term' : risk === 'high' ? ', high risk' : '');
const reasonText = (r: RuleHit) => (r.before !== undefined || r.after !== undefined ? `${r.rule} "${r.before ?? ''}" to "${r.after ?? ''}"` : r.rule);
const day = (iso: string) => `${iso.slice(0, 16).replace('T', ' ')} UTC`;

async function trackedItem(issueKey: string) {
  const item = await sql.getArtifactByKey(issueKey);
  if (!item) throw new AppError('NOT_TRACE_ITEM', `${issueKey} is not an item Tracewright traces.`);
  return item;
}

async function browsable(projectKey: string) {
  const project = await jiraProject(projectKey);
  if (!project) throw new AppError('NOT_FOUND', `Project ${projectKey} was not found.`);
  return project;
}

// ---------- the seven actions ----------

export const actGetImpactCone = action(async (input) => {
  const issueKey = required(input.issueKey, 'issue key');
  const item = await trackedItem(issueKey);
  const changes = await sql.listChangesByIssue(item.issueId);
  const semantic = latestSemanticChange(item.issueId, changes.map(engineChange));
  const impact = semantic ? await sql.getImpact(semantic.id) : undefined;
  const records = await sql.getArtifacts(impact ? coneIds(impact) : [item.issueId]);
  const viewer = await viewerFor(records, await siteUrl(input.siteUrl));
  if (!viewer.canSee(item.issueId)) throw new AppError('NOT_FOUND', `${issueKey} was not found.`);
  if (!semantic) return { summary: `${issueKey} has no semantic change recorded, so it has no impact cone.`, change: null, cone: null };
  const change = changes.find((c) => c.changeId === semantic.id)!;
  const names = await displayNames([change.actorAccountId, change.escalatedBy]);
  const view = changeSummary(change, item.issueKey, names, impact);
  if (!impact) {
    return { summary: `${issueKey} changed to revision ${change.toRevision}; its impact cone is still being computed.`, change: view, cone: null };
  }
  const states = new Map((await sql.listLinksTouchingProject(impact.projectId)).map((l) => [l.linkId, l.state]));
  const cone = coneView(impact, viewer, states);
  const stillSuspect = cone.edges.filter((e) => e.state === 'suspect').length;
  const why = change.reasons.length ? ` (${change.reasons.map(reasonText).join('; ')})` : '';
  return {
    summary:
      `${issueKey} changed from revision ${change.fromRevision} to ${change.toRevision} on ${day(change.escalatedAt ?? change.createdAt)}` +
      `${riskWords(view.risk)}${why}. ` +
      `The impact cone holds ${count(impact.coneNodes, 'item')} beyond ${issueKey} with score ${impact.score}; ` +
      `${count(impact.suspectLinks, 'link')} became suspect and ${stillSuspect} ${stillSuspect === 1 ? 'is' : 'are'} still suspect.`,
    change: view,
    cone,
    hiddenCount: cone.hiddenCount,
  };
});

export const actListOpenProof = action(async (input) => {
  const projectKey = required(input.projectKey, 'project key');
  const project = await browsable(projectKey);
  const rel = await loadRelease(projectKey, input.fixVersion);
  const scope = scopeName(projectKey, input.fixVersion);
  if (!rel) return { summary: `${scope} has no items that Tracewright traces yet.`, links: [], gaps: [] };
  const r = await readinessView(rel, await siteUrl(input.siteUrl), project);
  const parts = openParts(r.counts, r.gaps.length);
  return {
    summary: parts.length
      ? `${scope} has ${count(r.blockers.length + r.gaps.length, 'open item')}: ${list(parts)}.`
      : `${scope} has no open proof: every link in scope is proven and every item is covered.`,
    links: r.blockers,
    gaps: r.gaps,
    hiddenCount: r.hiddenCount,
  };
});

export const actGetReleaseReadiness = action(async (input) => {
  const projectKey = required(input.projectKey, 'project key');
  const project = await browsable(projectKey);
  const rel = await loadRelease(projectKey, input.fixVersion);
  const scope = scopeName(projectKey, input.fixVersion);
  if (!rel) return { summary: `${scope} has no items that Tracewright traces yet.`, readiness: null };
  const r = await readinessView(rel, await siteUrl(input.siteUrl), project);
  const parts = openParts(r.counts, r.gaps.length);
  const summary =
    r.percent === null
      ? `${scope} has nothing to prove yet: no requirement in scope has trace links.`
      : r.gate === 'ready'
        ? `${scope} is ${r.percent}% proven and ready.`
        : `${scope} is ${r.percent}% proven and not ready: ${list(parts)}.`;
  return { summary, readiness: r, hiddenCount: r.hiddenCount };
});

export const actExplainTrace = action(async (input) => {
  const issueKey = required(input.issueKey, 'issue key');
  const item = await trackedItem(issueKey);
  const graph = await loadProjectGraph(item.projectId);
  const cone = buildCone(item.issueId, graph.artifacts.map(engineArtifact), graph.links.map(engineLink), graph.states, graph.effSev);
  const viewer = await viewerFor(
    [item.issueId, ...cone.nodes.map((n) => n.id)].flatMap((id) => graph.byId.get(id) ?? []),
    await siteUrl(input.siteUrl),
  );
  if (!viewer.canSee(item.issueId)) throw new AppError('NOT_FOUND', `${issueKey} was not found.`);
  const byLink = new Map(graph.links.map((l) => [l.linkId, l]));
  const records = cone.edges.flatMap((e) => byLink.get(e.linkId) ?? []);
  const ctx = await linkContext(records);
  const links = records.map((l) => linkView(l, viewer, ctx));
  const side = (direction: 'up' | 'down') =>
    cone.nodes.filter((n) => n.direction === direction).map((n) => ({ ring: n.ring, item: viewer.ref(n.id) }));
  const upstream = side('up');
  const downstream = side('down');
  const states = (['proven', 'suspect', 'failed', 'unproven'] as const).flatMap((s) => {
    const n = links.filter((l) => l.state === s).length;
    return n ? [`${n} ${s}`] : [];
  });
  return {
    summary:
      `${issueKey} is a ${item.kind} at revision ${item.revision}. It depends on ${count(upstream.length, 'item')} and ` +
      `${count(downstream.length, 'item')} depend on it, through ${count(links.length, 'link')}` +
      (states.length ? `: ${list(states)}.` : '.'),
    item: viewer.ref(item.issueId),
    upstream,
    downstream,
    links,
    truncated: cone.truncated,
    hiddenCount: viewer.hiddenCount,
  };
});

/** The change an issue key narrows the plan to: its latest semantic change. */
async function changeOf(issueKey: string | undefined): Promise<{ changeId?: string; none?: string }> {
  if (!issueKey) return {};
  const item = await trackedItem(issueKey);
  const semantic = latestSemanticChange(item.issueId, (await sql.listChangesByIssue(item.issueId)).map(engineChange));
  return semantic ? { changeId: semantic.id } : { none: `${issueKey} has no semantic change, so nothing needs re-verifying because of it.` };
}

export const actPlanReverification = action(async (input) => {
  const projectKey = required(input.projectKey, 'project key');
  const project = await browsable(projectKey);
  const { changeId, none } = await changeOf(input.issueKey);
  if (none) return { summary: none, items: [] };
  const rel = await loadRelease(projectKey, input.fixVersion);
  const scope = scopeName(projectKey, input.fixVersion);
  if (!rel) return { summary: `${scope} has no items that Tracewright traces yet.`, items: [] };
  const { items, hiddenCount } = await planView(rel, await siteUrl(input.siteUrl), project.lead?.accountId, changeId);
  const reruns = items.filter((i) => i.type === 'rerun').length;
  return {
    summary: items.length
      ? `The re-verification plan for ${scope.charAt(0).toLowerCase()}${scope.slice(1)} has ${count(items.length, 'item')}: ` +
        `${count(reruns, 'test rerun')} and ${count(items.length - reruns, 'link reconfirmation')}.`
      : `${scope} has nothing to re-verify.`,
    items,
    hiddenCount,
  };
});

export const actCreateReverifyTasks = action(async (input) => {
  const projectKey = required(input.projectKey, 'project key');
  const { changeId, none } = await changeOf(input.issueKey);
  if (none) return { summary: none, created: [], skipped: 0 };
  const rel = await loadRelease(projectKey, input.fixVersion);
  if (!rel) return { summary: `${scopeName(projectKey, input.fixVersion)} has no items that Tracewright traces yet.`, created: [], skipped: 0 };
  // The same code as the createTasks resolver. Rovo may not name the user; the audit then says 'rovo'.
  const { created, skipped, deferred } = await createReverificationTasks(rel, input.accountId ?? 'rovo', changeId);
  const sentences = [
    created.length
      ? `Created ${count(created.length, 're-verification task')} in ${projectKey}: ${created.map((c) => c.taskKey).join(', ')}.`
      : `Created no new tasks in ${projectKey}.`,
    ...(skipped ? [`${count(skipped, 'plan item')} already had a task.`] : []),
    ...(deferred ? [`${deferred} more ${deferred === 1 ? 'item waits' : 'items wait'} for the next call (at most 25 per call).`] : []),
  ];
  return { summary: sentences.join(' '), created, skipped };
});

/**
 * What an edit would do before anyone makes it: the classifier's verdict on the proposed text and, for a
 * semantic edit, the links that would lose their proof and the items the change would reach. Reads only;
 * nothing is saved, and the real edit is still classified and recorded when it happens.
 */
export const actCheckProposedEdit = action(async (input) => {
  const issueKey = required(input.issueKey, 'issue key');
  if (!input.proposedSummary && !input.proposedDescription) throw new AppError('VALIDATION', 'Give the proposed summary or description.');
  const item = await trackedItem(issueKey);
  const graph = await loadProjectGraph(item.projectId);
  const viewer = await viewerFor(graph.artifacts, await siteUrl(input.siteUrl));
  if (!viewer.canSee(item.issueId)) throw new AppError('NOT_FOUND', `${issueKey} was not found.`);
  const cut = item.contentText.indexOf('\n');
  const proposed = buildContent(input.proposedSummary ?? item.contentText.slice(0, cut), input.proposedDescription ?? item.contentText.slice(cut + 1));
  const settings = await getSettings();
  const { classification, reasons } = classify(item.contentText, proposed, { protectedTerms: settings.protectedTerms[item.projectKey] ?? [] });
  const why = reasons.length ? ` (${reasons.map(reasonText).join('; ')})` : '';
  const risk = changeRisk(classification, reasons);
  if (classification !== 'semantic') {
    return {
      summary: reasons.length
        ? `The proposed edit to ${issueKey} is editorial${why}: it keeps revision ${item.revision} and no link loses its proof. Nothing was saved.`
        : `The proposed text of ${issueKey} is the same as the current text after normalising, so the edit changes nothing. Nothing was saved.`,
      classification,
      reasons,
      wouldBecomeSuspect: [],
      reach: [],
    };
  }
  // A semantic edit raises the revision, so every link on the item that is proven now becomes suspect.
  const touches = (l: { fromIssueId: string; toIssueId: string }) => l.fromIssueId === item.issueId || l.toIssueId === item.issueId;
  const lost = graph.links.filter((l) => touches(l) && graph.states.get(l.linkId) === 'proven');
  const states = new Map(graph.states);
  for (const l of lost) states.set(l.linkId, 'suspect');
  const cone = buildCone(item.issueId, graph.artifacts.map(engineArtifact), graph.links.map(engineLink), states, graph.effSev);
  const wouldBecomeSuspect = lost.map((l) => ({ from: viewer.ref(l.fromIssueId), type: l.linkType, to: viewer.ref(l.toIssueId) }));
  const reach = cone.nodes.map((n) => ({ item: viewer.ref(n.id), ring: n.ring, direction: n.direction }));
  const keyOf = (r: (typeof wouldBecomeSuspect)[number]['from']) => (r.redacted ? undefined : r.issueKey);
  const named = wouldBecomeSuspect.flatMap((l) => (keyOf(l.from) && keyOf(l.to) ? [`${keyOf(l.from)} ${l.type} ${keyOf(l.to)}`] : []));
  return {
    summary:
      `The proposed edit to ${issueKey} is a semantic change${riskWords(risk)}${why}. Saving it would raise ${issueKey} to revision ${item.revision + 1} ` +
      `and make ${count(lost.length, 'proven link')} suspect${named.length ? ` (${named.join(', ')})` : ''}, reaching ${count(reach.length, 'item')} ` +
      `with impact score ${cone.score}. Each link then needs a passing run that covers revision ${item.revision + 1}, or a confirmation by ` +
      `someone other than the person who makes the edit. Nothing was saved.`,
    classification,
    risk,
    reasons,
    revisionAfter: item.revision + 1,
    wouldBecomeSuspect,
    reach,
    score: cone.score,
    hiddenCount: viewer.hiddenCount,
  };
});
