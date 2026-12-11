// Status: run locally
// Issue panel resolvers: the proof panel, stored cones, the change list, escalation and confirmation.
// Reads stored state; writes one small row at most and leaves link states to the recompute consumer (ER-27).
import { userJira, visibleKeys } from '../adapters/jira';
import { getPending, getSettings, setPending } from '../adapters/kvs';
import { pushRecompute } from '../adapters/queue';
import * as sql from '../adapters/sql';
import type { EvidenceRecord, LinkRecord } from '../adapters/sql';
import { checkIndependence, escalate, kindOf, latestSemanticChange, linkState, ownSeverity, stampLink } from '../engine';
import { AppError } from '../lib/envelope';
import { newId } from '../lib/ids';
import { engineChange, engineEvidence, engineLink, linkText } from '../lib/ledger';
import { toIso } from '../lib/time';
import { changeSummary, coneIds, coneView, displayNames, linkContext, linkView, siteUrl, viewerFor } from '../lib/views';
import type { PanelView } from '../shared/types';
import { MAX_SUMMARY_LENGTH } from '../webtrigger/benchIngest';
import { optionalText, requireProjectPermission, text, type Handlers } from './context';

const now = () => toIso(new Date());
const notFound = (what: string) => new AppError('NOT_FOUND', `${what} was not found.`);

async function audit(projectId: string, actor: string, action: string, target: string, detail: Record<string, unknown>) {
  await sql.appendAudit({ auditId: newId(), projectId, at: now(), actor, action, target, detail });
}

async function currentStates(projectId: string) {
  return new Map((await sql.listLinksTouchingProject(projectId)).map((l) => [l.linkId, l.state]));
}

/** A labelled issue Tracewright has not registered yet: shown as pending, and one recompute is queued. */
async function unregistered(issueKey: string, site: string): Promise<PanelView> {
  const issue = await userJira.getIssue(issueKey);
  if (!issue) throw notFound(`Issue ${issueKey}`);
  const settings = await getSettings();
  const labels: string[] = issue.fields.labels ?? [];
  const { kind } = kindOf({ labels, issueTypeName: issue.fields.issuetype?.name }, settings);
  if (!kind) {
    throw new AppError('NOT_TRACE_ITEM', `${issue.key} is not a trace item. Add a Tracewright kind label to trace it.`);
  }
  const issueId = String(issue.id);
  if (!(await getPending(issueId))) {
    await setPending(issueId, now());
    await pushRecompute([{ type: 'issue', issueId, eventType: 'tracewright:panel' }]);
  }
  return {
    item: {
      redacted: false,
      issueKey: issue.key,
      kind,
      title: String(issue.fields.summary ?? ''),
      revision: 1,
      effSeverity: ownSeverity(labels, settings.severityLabels),
      url: `${site}/browse/${encodeURIComponent(issue.key)}`,
    },
    links: [],
    proven: 0,
    total: 0,
    pending: true,
    computedAt: now(),
  };
}

export const panelResolvers: Pick<Handlers, 'getPanel' | 'getCone' | 'listChanges' | 'escalateChange' | 'attestLink'> = {
  async getPanel(payload, ctx) {
    const issueKey = text(payload.issueKey, 'issueKey');
    const site = await siteUrl(ctx.siteUrl);
    const item = await sql.getArtifactByKey(issueKey);
    if (!item) return unregistered(issueKey, site);

    const [links, changes, pending] = await Promise.all([
      sql.listLinksForIssue(item.issueId),
      sql.listChangesByIssue(item.issueId),
      getPending(item.issueId),
    ]);
    const latest = changes[0];
    const semantic = latestSemanticChange(item.issueId, changes.map(engineChange));
    const impacts = new Map(
      (await sql.listImpacts([...new Set([latest?.changeId, semantic?.id].filter((id): id is string => !!id))])).map((i) => [i.changeId, i]),
    );
    // The cone is shown while the change it explains still has suspect links on this item.
    const stillSuspect = !!semantic && links.some((l) => l.state === 'suspect' && l.suspectChangeId === semantic.id);
    const coneImpact = stillSuspect ? impacts.get(semantic.id) : undefined;

    const ids = new Set([item.issueId, ...links.flatMap((l) => [l.fromIssueId, l.toIssueId]), ...(coneImpact ? coneIds(coneImpact) : [])]);
    const records = await sql.getArtifacts([...ids]);
    const live = new Set(records.filter((r) => !r.deleted).map((r) => r.issueId));
    const shown = links.filter((l) => live.has(l.fromIssueId) && live.has(l.toIssueId));
    const viewer = await viewerFor(records, site);
    if (!viewer.canSee(item.issueId)) throw notFound(`Issue ${issueKey}`);

    const lctx = await linkContext(shown, undefined, [latest?.actorAccountId ?? null, latest?.escalatedBy ?? null].filter((x): x is string => !!x));
    return {
      item: viewer.ref(item.issueId),
      links: shown.map((l) => linkView(l, viewer, lctx)),
      proven: shown.filter((l) => l.state === 'proven').length,
      total: shown.length,
      ...(latest ? { latestChange: changeSummary(latest, item.issueKey, lctx.names, impacts.get(latest.changeId)) } : {}),
      ...(coneImpact ? { cone: coneView(coneImpact, viewer, await currentStates(item.projectId)) } : {}),
      pending: !!pending,
      computedAt: now(),
    };
  },

  async getCone(payload, ctx) {
    const changeId = text(payload.changeId, 'changeId', 64);
    const impact = await sql.getImpact(changeId);
    if (!impact) throw notFound('The impact cone of this change');
    const viewer = await viewerFor(await sql.getArtifacts(coneIds(impact)), await siteUrl(ctx.siteUrl));
    if (!viewer.canSee(impact.issueId)) throw notFound('The impact cone of this change');
    return coneView(impact, viewer, await currentStates(impact.projectId));
  },

  async listChanges(payload, ctx) {
    const projectKey = text(payload.projectKey, 'projectKey');
    const fixVersion = optionalText(payload.fixVersion, 'fixVersion');
    const limit = typeof payload.limit === 'number' && Number.isInteger(payload.limit) && payload.limit > 0 ? Math.min(payload.limit, 200) : 50;
    const project = await sql.getProjectByKey(projectKey);
    if (!project) return [];
    const rows = await sql.listChangesByProject(project.projectId, fixVersion ? 200 : limit);
    const records = await sql.getArtifacts([...new Set(rows.map((c) => c.issueId))]);
    const byId = new Map(records.map((r) => [r.issueId, r]));
    const viewer = await viewerFor(records, await siteUrl(ctx.siteUrl));
    // A change to a hidden item is left out: its reasons quote the item's text.
    const shown = rows
      .filter((c) => byId.has(c.issueId) && (!fixVersion || byId.get(c.issueId)!.fixVersions.includes(fixVersion)))
      .filter((c) => viewer.canSee(c.issueId))
      .slice(0, limit);
    const [impacts, names] = await Promise.all([
      sql.listImpacts(shown.map((c) => c.changeId)),
      displayNames(shown.flatMap((c) => [c.actorAccountId, c.escalatedBy])),
    ]);
    const impactOf = new Map(impacts.map((i) => [i.changeId, i]));
    return shown.map((c) => changeSummary(c, byId.get(c.issueId)!.issueKey, names, impactOf.get(c.changeId)));
  },

  async escalateChange(payload, ctx) {
    const changeId = text(payload.changeId, 'changeId', 64);
    const reason = typeof payload.reason === 'string' ? payload.reason.trim() : '';
    if (reason.length < 10 || reason.length > 500) throw new AppError('VALIDATION', 'Give a reason of 10 to 500 characters.');
    const change = await sql.getChange(changeId);
    const artifact = change && (await sql.getArtifact(change.issueId));
    if (!change || !artifact || artifact.deleted) throw notFound('The change');
    if (!(await visibleKeys([artifact.issueKey])).has(artifact.issueKey)) throw notFound('The change');
    await requireProjectPermission('EDIT_ISSUES', artifact.projectKey);

    const at = now();
    const current = Math.max(artifact.revision, ...(await sql.listChangesByIssue(artifact.issueId)).map((c) => c.toRevision));
    const raised = escalate(engineChange(change), current, { by: ctx.accountId, reason, at });
    if (!raised) throw new AppError('VALIDATION', 'This change is already semantic.');
    await sql.markChangeEscalated(changeId, raised.toRevision, ctx.accountId, reason, at);
    await audit(artifact.projectId, ctx.accountId, 'CHANGE_ESCALATED', changeId, {
      issueKey: artifact.issueKey,
      fromRevision: change.fromRevision,
      toRevision: raised.toRevision,
      reason,
    });
    // The consumer raises the revision from the change row, re-evaluates the links and stores the cone.
    await setPending(artifact.issueId, at);
    await pushRecompute([{ type: 'issue', issueId: artifact.issueId, eventType: 'tracewright:escalated' }]);
    const names = await displayNames([change.actorAccountId, ctx.accountId]);
    return changeSummary(
      { ...change, classification: 'semantic', toRevision: raised.toRevision, escalatedBy: ctx.accountId, escalationReason: reason, escalatedAt: at },
      artifact.issueKey,
      names,
    );
  },

  async attestLink(payload, ctx) {
    const linkId = text(payload.linkId, 'linkId', 64);
    const note = text(payload.note, 'A note', MAX_SUMMARY_LENGTH);
    const link = await sql.getLink(linkId);
    if (!link) throw notFound('The link');
    const ends = new Map((await sql.getArtifacts([link.fromIssueId, link.toIssueId])).map((a) => [a.issueId, a]));
    const from = ends.get(link.fromIssueId);
    const to = ends.get(link.toIssueId);
    if (!from || !to || from.deleted || to.deleted) throw notFound('The link');
    const viewer = await viewerFor([from, to], await siteUrl(ctx.siteUrl));
    if (!viewer.canSee(from.issueId) || !viewer.canSee(to.issueId)) throw notFound('The link');
    await requireProjectPermission('EDIT_ISSUES', from.projectKey);
    // A test link is proven by a passing run only (engine proof.ts); a note never stands in for a test result.
    if (link.linkType === 'verifies')
      throw new AppError('VALIDATION', `${linkText(from.issueKey, link.linkType, to.issueKey)} is a test link. Only a passing run of ${from.issueKey} proves it.`);

    const [settings, changes, proofs] = await Promise.all([
      getSettings(),
      sql.listChangesForIssues([from.issueId, to.issueId]),
      sql.listEvidenceForLinks([linkId]),
    ]);
    const engineLinkValue = engineLink(link);
    // The latest passing confirmation or baseline: every change since it is what this confirmation signs off.
    const last = proofs.filter((e) => e.result === 'pass').sort((a, b) => (a.runAt < b.runAt ? 1 : a.runAt > b.runAt ? -1 : 0))[0];
    const check = checkIndependence(engineLinkValue, ctx.accountId, changes.map(engineChange), settings.independenceRule, last?.covers ?? {});
    if (!check.allowed) {
      const own = changes.find((c) => c.changeId === check.changeId);
      const key = own?.issueId === to.issueId ? to.issueKey : from.issueKey;
      throw new AppError('INDEPENDENCE_VIOLATION', `You changed ${key} since this link was last confirmed, so someone else must confirm it.`);
    }

    const at = now();
    const revisionOf = (id: string) => (id === from.issueId ? from.revision : to.revision);
    const evidence: EvidenceRecord = {
      evidenceId: newId(),
      projectId: from.projectId,
      kind: 'attestation',
      testIssueId: null,
      linkId,
      result: 'pass',
      source: 'manual',
      externalRunId: null,
      reportUrl: null,
      summary: note,
      covers: stampLink(engineLinkValue, revisionOf),
      actorAccountId: ctx.accountId,
      runAt: at,
      recordedAt: at,
      graphStatus: 'skipped',
      graphExternalId: null,
    };
    await sql.insertEvidence(evidence);
    await audit(from.projectId, ctx.accountId, 'LINK_ATTESTED', linkId, {
      link: linkText(from.issueKey, link.linkType, to.issueKey),
      evidenceId: evidence.evidenceId,
      note,
      covers: evidence.covers,
      ...(settings.independenceRule ? {} : { independenceRule: 'off' }),
      ...(check.waivedChangeId ? { waivedChangeId: check.waivedChangeId } : {}),
    });
    await Promise.all([setPending(from.issueId, at), setPending(to.issueId, at)]);
    await pushRecompute([{ type: 'evidence', evidenceId: evidence.evidenceId }]);

    // The state the consumer will store, computed now from the same inputs (a design link: no runs).
    const all = new Map([...proofs, evidence].map((e) => [e.evidenceId, engineEvidence(e)]));
    const result = linkState(engineLinkValue, { revisionOf, evidence: [...all.values()], changes: changes.map(engineChange) });
    const computed: LinkRecord = {
      ...link,
      state: result.state,
      suspectChangeId: result.suspectChangeId ?? null,
      provenByEvidenceId: result.provenBy?.id ?? null,
      provenAt: result.provenBy?.runAt ?? null,
    };
    const lctx = await linkContext([computed], changes);
    return linkView(computed, viewer, lctx);
  },
};

