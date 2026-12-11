// Status: run locally
// Stored rows as the API types the UI and the actions return, filtered by what the calling user may see
// (architecture 6): one bulk visibility call per response, hidden items replaced by { redacted: true }.
import { appJira, userJira, visibleKeys } from '../adapters/jira';
import * as sql from '../adapters/sql';
import type { ArtifactRecord, ChangeRecord, EvidenceRecord, ImpactRecord, LinkRecord } from '../adapters/sql';
import { changeRisk } from '../engine';
import type { ArtifactRef, ChangeSummary, Cone, ConeNode, LinkState, LinkView } from '../shared/types';
import type { StoredCone } from './ledger';

let serverUrl: string | undefined;

/** The site URL for issue links: from the invocation context, else asked of Jira once per runtime. */
export async function siteUrl(fromContext?: string): Promise<string> {
  if (fromContext) return fromContext.replace(/\/+$/, '');
  serverUrl ??= (await appJira.getServerInfo()).baseUrl.replace(/\/+$/, '');
  return serverUrl;
}

export type Viewer = {
  record: (issueId: string) => ArtifactRecord | undefined;
  canSee: (issueId: string) => boolean;
  /** The item as the user may see it; a hidden or unknown item counts towards hiddenCount. */
  ref: (issueId: string) => ArtifactRef;
  /** Distinct items redacted by ref() so far. */
  readonly hiddenCount: number;
};

export async function viewerFor(records: ArtifactRecord[], site: string): Promise<Viewer> {
  const byId = new Map(records.map((r) => [r.issueId, r]));
  const visible = await visibleKeys([...byId.values()].map((r) => r.issueKey));
  const hidden = new Set<string>();
  const canSee = (id: string) => {
    const a = byId.get(id);
    return !!a && visible.has(a.issueKey);
  };
  return {
    record: (id) => byId.get(id),
    canSee,
    ref(id) {
      const a = byId.get(id);
      if (!a || !canSee(id)) {
        hidden.add(id);
        return { redacted: true };
      }
      return {
        redacted: false,
        issueKey: a.issueKey,
        kind: a.kind,
        title: a.title,
        revision: a.revision,
        effSeverity: a.effSeverity,
        url: `${site}/browse/${encodeURIComponent(a.issueKey)}`,
      };
    },
    get hiddenCount() {
      return hidden.size;
    },
  };
}

const PSEUDO_ACTORS = new Set(['app', 'bench']);

/** Display names for account ids, one bulk call as the user. Names are cosmetic: a failure leaves ids. */
export async function displayNames(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => !!id && !PSEUDO_ACTORS.has(id)))];
  if (wanted.length === 0) return new Map();
  try {
    return new Map((await userJira.getUsers(wanted)).map((u) => [u.accountId, u.displayName]));
  } catch (error) {
    console.warn('Display names unavailable', error instanceof Error ? error.message : error);
    return new Map();
  }
}

export const nameOf = (names: Map<string, string>, id: string) => names.get(id) ?? id;

/** What a set of link views needs besides the rows: the proving evidence and the changes behind suspect states. */
export type LinkContext = { evidence: Map<string, EvidenceRecord>; changes: Map<string, ChangeRecord>; names: Map<string, string> };

export async function linkContext(links: LinkRecord[], changes?: ChangeRecord[], moreActors: string[] = []): Promise<LinkContext> {
  const evidenceIds = [...new Set(links.flatMap((l) => (l.provenByEvidenceId ? [l.provenByEvidenceId] : [])))];
  const [evidence, changeRows] = await Promise.all([
    sql.listEvidenceByIds(evidenceIds),
    changes ?? sql.listChangesForIssues([...new Set(links.flatMap((l) => [l.fromIssueId, l.toIssueId]))]),
  ]);
  const names = await displayNames([...evidence.map((e) => e.actorAccountId), ...moreActors]);
  return {
    evidence: new Map(evidence.map((e) => [e.evidenceId, e])),
    changes: new Map(changeRows.map((c) => [c.changeId, c])),
    names,
  };
}

function defaultSummary(e: EvidenceRecord): string {
  if (e.kind === 'run') return e.result === 'pass' ? 'The run passed.' : 'The run failed.';
  return e.kind === 'baseline' ? 'Baseline taken when Tracewright first saw this link.' : 'Confirmed by hand.';
}

/** A link as the user may see it. Evidence text and the task key are shown only when both ends are visible. */
export function linkView(l: LinkRecord, viewer: Viewer, ctx: LinkContext): LinkView {
  const from = viewer.ref(l.fromIssueId);
  const to = viewer.ref(l.toIssueId);
  const open = !from.redacted && !to.redacted;
  const view: LinkView = { linkId: l.linkId, type: l.linkType, from, to, state: l.state };
  const e = l.provenByEvidenceId ? ctx.evidence.get(l.provenByEvidenceId) : undefined;
  if (e && open) {
    view.provenBy = {
      evidenceId: e.evidenceId,
      kind: e.kind,
      source: e.source,
      at: e.runAt,
      ...(e.actorAccountId ? { by: nameOf(ctx.names, e.actorAccountId) } : {}),
      summary: e.summary || defaultSummary(e),
    };
  }
  if (l.state === 'suspect' && l.suspectChangeId) {
    const c = ctx.changes.get(l.suspectChangeId);
    const changed = c ? viewer.ref(c.issueId) : undefined;
    view.suspectSince = {
      changeId: l.suspectChangeId,
      at: c?.escalatedAt ?? c?.createdAt ?? l.updatedAt,
      ...(c && changed && !changed.redacted ? { issueKey: changed.issueKey, revision: c.toRevision } : {}),
    };
  }
  if (l.taskIssueKey && open) view.taskKey = l.taskIssueKey;
  return view;
}

/** The risk rank of a stored change, from its rule hits and whether a person escalated it. */
export const riskOf = (c: ChangeRecord) => changeRisk(c.classification, c.reasons, !!c.escalatedAt);

export function changeSummary(c: ChangeRecord, issueKey: string, names: Map<string, string>, impact?: ImpactRecord): ChangeSummary {
  const risk = riskOf(c);
  return {
    changeId: c.changeId,
    issueKey,
    classification: c.classification,
    ...(risk ? { risk } : {}),
    reasons: c.reasons,
    fromRevision: c.fromRevision,
    toRevision: c.toRevision,
    ...(c.actorAccountId ? { actor: nameOf(names, c.actorAccountId) } : {}),
    at: c.createdAt,
    ...(c.escalatedAt
      ? { escalated: { by: nameOf(names, c.escalatedBy ?? ''), reason: c.escalationReason ?? '', at: c.escalatedAt } }
      : {}),
    ...(impact ? { impact: { score: impact.score, suspectLinks: impact.suspectLinks, coneNodes: impact.coneNodes } } : {}),
    text: { before: c.beforeText, after: c.afterText },
  };
}

/** Issue ids a stored cone mentions, origin first. */
export const coneIds = (impact: ImpactRecord) => {
  const cone = impact.cone as StoredCone;
  return [cone.originId, ...cone.nodes.map((n) => n.id)];
};

/**
 * The stored cone as the API type: the origin prepended as nodes[0] (ring 0), edges as indexes, and
 * each edge's current state where the link still exists.
 */
export function coneView(impact: ImpactRecord, viewer: Viewer, currentStates: Map<string, LinkState>): Cone {
  const stored = impact.cone as StoredCone;
  const ids = coneIds(impact);
  const index = new Map(ids.map((id, i) => [id, i]));
  const nodes: ConeNode[] = [
    { ref: viewer.ref(stored.originId), ring: 0, direction: 'up' },
    ...stored.nodes.map((n) => ({ ref: viewer.ref(n.id), ring: n.ring, direction: n.direction })),
  ];
  const edges = stored.edges.flatMap((e) => {
    const fromIndex = index.get(e.from);
    const toIndex = index.get(e.to);
    if (fromIndex === undefined || toIndex === undefined) return [];
    return [{ linkId: e.linkId, fromIndex, toIndex, type: e.type, state: currentStates.get(e.linkId) ?? e.state }];
  });
  return {
    changeId: impact.changeId,
    origin: nodes[0].ref,
    nodes,
    edges,
    score: stored.score,
    truncated: stored.truncated,
    // The UI reads totalNodes with the origin counted, like nodes.
    totalNodes: (stored.totalNodes ?? stored.nodes.length) + 1,
    hiddenCount: nodes.filter((n) => n.ref.redacted).length,
    computedAt: impact.createdAt,
  };
}

/** The audit target's kind, from the action name (tw_audit keeps one target column). */
export function targetTypeOf(action: string): string {
  if (action.startsWith('LINK_')) return 'link';
  if (action.startsWith('CHANGE_')) return 'change';
  if (action.startsWith('EVIDENCE_') || action.startsWith('GRAPH_')) return 'evidence';
  if (/^(TASKS|ARTIFACT|IMPACT)_/.test(action)) return 'issue';
  // Their target is a project key, which the Audit tab shows as is.
  if (action === 'SEED_LOADED' || action === 'REINDEXED') return 'project';
  return 'app';
}
