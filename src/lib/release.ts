// Status: run locally
// Readiness, the re-verification plan and task creation over stored state, shared by the resolvers
// and the Rovo actions. Reads SQL and KVS; the only Jira calls are as the user. Never calls Teamwork
// Graph: reviewers come from the cached team context (ER-04).
import { standardIssueType, textToAdf, userJira, visibleKeys, type JiraProject } from '../adapters/jira';
import { getTeamCache } from '../adapters/kvs';
import * as sql from '../adapters/sql';
import type { ChangeRecord, LinkRecord } from '../adapters/sql';
import { buildPlan, computeReadiness, selectTasks, type PlanEntry, type ReadinessResult } from '../engine';
import type { PlanItem, Readiness } from '../shared/types';
import { AppError } from './envelope';
import { newId } from './ids';
import { engineArtifact, engineChange, engineLink, loadProjectGraph, type ProjectGraph } from './ledger';
import { toIso } from './time';
import { displayNames, linkContext, linkView, nameOf, riskOf, viewerFor } from './views';

export const TASK_LABEL = 'tracewright-reverify';

export type Release = {
  projectId: string;
  projectKey: string;
  fixVersion?: string;
  graph: ProjectGraph;
  result: ReadinessResult;
  changes: ChangeRecord[];
};

/** Stored state of a project (and fix version). Undefined when Tracewright tracks nothing in it. */
export async function loadRelease(projectKey: string, fixVersion?: string): Promise<Release | undefined> {
  const project = await sql.getProjectByKey(projectKey);
  if (!project) return undefined;
  const graph = await loadProjectGraph(project.projectId);
  const scope = { projectId: project.projectId, ...(fixVersion ? { fixVersion } : {}) };
  const result = computeReadiness(scope, graph.artifacts.map(engineArtifact), graph.links.map(engineLink), graph.states, graph.effSev);
  const changes = await sql.listChangesForIssues(graph.artifacts.map((a) => a.issueId));
  return { projectId: project.projectId, projectKey: project.projectKey, ...(fixVersion ? { fixVersion } : {}), graph, result, changes };
}

export function emptyReadiness(projectKey: string, fixVersion?: string): Readiness {
  return {
    projectKey,
    ...(fixVersion ? { fixVersion } : {}),
    percent: null,
    gate: 'not-ready',
    counts: { units: 0, proven: 0, suspect: 0, failed: 0, unproven: 0 },
    blockers: [],
    gaps: [],
    hiddenCount: 0,
    computedAt: toIso(new Date()),
  };
}

const blockerLinks = (rel: Release): LinkRecord[] => {
  const byId = new Map(rel.graph.links.map((l) => [l.linkId, l]));
  return rel.result.blockers.flatMap((b) => (b.type === 'link' && byId.has(b.linkId) ? [byId.get(b.linkId)!] : []));
};

/** The project as the user sees it in Jira: lead for the owner fallback, issue types for tasks. */
export const jiraProject = (projectKey: string) => userJira.getProject(projectKey);

/** Plan entries for the release's non-proven links (engine spec 10), optionally for one change. */
export async function planEntries(rel: Release, lead: string | undefined, changeId?: string): Promise<PlanEntry[]> {
  const team = await getTeamCache(rel.projectId, new Date());
  const plan = buildPlan({
    links: blockerLinks(rel).map(engineLink),
    states: rel.graph.states,
    artifacts: rel.graph.artifacts.map(engineArtifact),
    effSev: rel.graph.effSev,
    // With their rule hits, so the plan can rank each change's risk.
    changes: rel.changes.map((c) => ({ ...engineChange(c), reasons: c.reasons })),
    reviewers: team?.context.members.map((m) => m.accountId) ?? [],
    projectLeadId: lead,
  });
  return changeId ? plan.filter((p) => p.changeId === changeId) : plan;
}

/** Runs of these items' tests that recompute has not processed yet: it stamps the test's own revision into covers. */
// ponytail: reads every run of the tests; move to a count query if projects reach thousands of runs.
export async function unprocessedRuns(items: { issueId: string; kind: string }[]): Promise<number> {
  const tests = items.filter((a) => a.kind === 'test').map((a) => a.issueId);
  return (await sql.listEvidenceForTests(tests)).filter(
    (e) => e.kind === 'run' && e.testIssueId !== null && !Object.hasOwn(e.covers, e.testIssueId),
  ).length;
}

export async function readinessView(rel: Release, site: string, project: JiraProject | undefined): Promise<Readiness> {
  const links = blockerLinks(rel);
  const plan = await planEntries(rel, project?.lead?.accountId);
  const owners = new Map(plan.flatMap((p) => (p.owner ? [[p.link.id, p.owner.accountId] as const] : [])));
  const ids = [...links.flatMap((l) => [l.fromIssueId, l.toIssueId]), ...rel.result.gaps.map((g) => g.artifactId)];
  const viewer = await viewerFor(ids.flatMap((id) => rel.graph.byId.get(id) ?? []), site);
  const ctx = await linkContext(links, rel.changes, [...owners.values()]);
  const blockers = links.map((l) => {
    const owner = owners.get(l.linkId);
    return { ...linkView(l, viewer, ctx), ...(owner ? { owner: { accountId: owner, displayName: nameOf(ctx.names, owner) } } : {}) };
  });
  const gaps = rel.result.gaps.map((g) => ({ rule: g.rule, item: viewer.ref(g.artifactId) }));
  const processingRuns = await unprocessedRuns(rel.graph.artifacts.filter((a) => a.projectId === rel.projectId));
  // The change behind each suspect link: a words-only one counts low; anything else, an unknown cause included, high.
  const lowRisk = links.filter((l) => {
    const change = l.state === 'suspect' && l.suspectChangeId ? ctx.changes.get(l.suspectChangeId) : undefined;
    return !!change && riskOf(change) === 'low';
  }).length;
  return {
    projectKey: rel.projectKey,
    ...(rel.fixVersion ? { fixVersion: rel.fixVersion } : {}),
    percent: rel.result.percent,
    gate: rel.result.gate,
    counts: rel.result.counts,
    suspectRisk: { high: rel.result.counts.suspect - lowRisk, low: lowRisk },
    blockers,
    gaps,
    hiddenCount: viewer.hiddenCount,
    ...(processingRuns ? { processingRuns } : {}),
    computedAt: toIso(new Date()),
  };
}

const taskKeyFor = (l: LinkRecord, p: PlanEntry) =>
  l.taskIssueKey && (l.taskForChangeId ?? 'none') === (p.changeId ?? 'none') ? l.taskIssueKey : undefined;

/** The plan as the user may see it. A reason naming a hidden item is replaced by a neutral one. */
export async function planView(
  rel: Release,
  site: string,
  lead: string | undefined,
  changeId?: string,
): Promise<{ items: PlanItem[]; hiddenCount: number }> {
  const plan = await planEntries(rel, lead, changeId);
  const byId = new Map(rel.graph.links.map((l) => [l.linkId, l]));
  const links = plan.map((p) => byId.get(p.link.id)!);
  const viewer = await viewerFor(
    links.flatMap((l) => [l.fromIssueId, l.toIssueId]).flatMap((id) => rel.graph.byId.get(id) ?? []),
    site,
  );
  const ctx = await linkContext(links, rel.changes, plan.flatMap((p) => (p.owner ? [p.owner.accountId] : [])));
  const items = plan.map((p): PlanItem => {
    const record = byId.get(p.link.id)!;
    const link = linkView(record, viewer, ctx);
    const open = !link.from.redacted && !link.to.redacted;
    const taskKey = open ? taskKeyFor(record, p) : undefined;
    return {
      key: p.key,
      type: p.type,
      link,
      reason: open ? p.reason : 'A linked item changed or its evidence is missing.',
      effSeverity: p.severity,
      ...(p.risk && open ? { risk: p.risk } : {}),
      ...(p.owner
        ? { suggestedOwner: { accountId: p.owner.accountId, displayName: nameOf(ctx.names, p.owner.accountId), source: p.owner.source } }
        : {}),
      ...(p.note ? { note: p.note } : {}),
      ...(taskKey ? { taskKey } : {}),
    };
  });
  return { items, hiddenCount: viewer.hiddenCount };
}

const VERBS = { verifies: 'verifies', implements: 'implements', mitigates: 'mitigates', derives: 'derives from' } as const;

/**
 * Creates one Jira task per plan item not yet tasked, as the user, at most 25 per call. The key
 * linkId:changeId is kept in tw_link.task_issue_key and task_for_change_id, so a second call skips
 * what the first created (ER-18). Items with an end the user cannot see are left out.
 */
export async function createReverificationTasks(
  rel: Release,
  accountId: string,
  changeId?: string,
): Promise<{ created: { key: string; taskKey: string }[]; skipped: number; deferred: number }> {
  const permissions = await userJira.myPermissions(['CREATE_ISSUES'], rel.projectKey);
  if (!permissions.CREATE_ISSUES) throw new AppError('FORBIDDEN', `You need permission to create issues in ${rel.projectKey}.`);
  const project = await jiraProject(rel.projectKey);
  if (!project) throw new AppError('NOT_FOUND', `Project ${rel.projectKey} was not found.`);

  const plan = await planEntries(rel, project.lead?.accountId, changeId);
  const record = (id: string) => rel.graph.byId.get(id)!;
  const visible = await visibleKeys(plan.flatMap((p) => [record(p.link.from).issueKey, record(p.link.to).issueKey]));
  const open = plan.filter((p) => visible.has(record(p.link.from).issueKey) && visible.has(record(p.link.to).issueKey));
  const existing = new Set(rel.graph.links.filter((l) => l.taskIssueKey).map((l) => `${l.linkId}:${l.taskForChangeId ?? 'none'}`));
  const { create, skipped, deferred } = selectTasks(open, existing);
  if (create.length === 0) return { created: [], skipped, deferred };

  const issueType = standardIssueType(project);
  const names = await displayNames(create.map((p) => p.owner?.accountId));
  const created: { key: string; taskKey: string }[] = [];
  for (const p of create) {
    const from = record(p.link.from);
    const to = record(p.link.to);
    const summary =
      p.type === 'rerun'
        ? `Re-run ${from.issueKey} against ${to.issueKey} revision ${to.revision}`
        : `Re-confirm that ${from.issueKey} ${VERBS[p.link.type]} ${to.issueKey}`;
    const owner = p.owner ? `Suggested owner: ${nameOf(names, p.owner.accountId)} (${p.owner.source}).` : (p.note ?? '');
    const task = await userJira.createIssue({
      project: { id: rel.projectId },
      issuetype: { id: issueType.id },
      summary: summary.slice(0, 255),
      labels: [TASK_LABEL],
      description: textToAdf(
        [
          p.reason,
          `${from.issueKey} ${VERBS[p.link.type]} ${to.issueKey} is ${p.state}.`,
          owner,
          `Plan item ${p.key}, created by Tracewright from the re-verification plan. Tracewright does not update this task afterwards.`,
        ].join('\n'),
      ),
    });
    await sql.setLinkTask(p.link.id, task.key, p.changeId ?? null, toIso(new Date()));
    created.push({ key: p.key, taskKey: task.key });
  }
  // One entry per call, naming the created issues by key (the Audit tab renders it as one sentence).
  await sql.appendAudit({
    auditId: newId(),
    projectId: rel.projectId,
    at: toIso(new Date()),
    actor: accountId,
    action: 'TASKS_CREATED',
    target: rel.projectKey,
    detail: { created: created.map((c) => c.taskKey), count: created.length, planKeys: created.map((c) => c.key), skipped, deferred },
  });
  return { created, skipped, deferred };
}
