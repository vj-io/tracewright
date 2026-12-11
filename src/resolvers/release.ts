// Status: run locally
// Project page resolvers: readiness, the re-verification plan, tasks, team context and versions.
// getTeamContext is the only caller of Teamwork Graph in the app (ER-04).
import { userJira } from '../adapters/jira';
import { getTeamCache, setTeamCache } from '../adapters/kvs';
import { getTeamContext, jiraProjectAri, userAri } from '../adapters/twg';
import { computeReadiness } from '../engine';
import { AppError } from '../lib/envelope';
import { engineArtifact, engineLink } from '../lib/ledger';
import { createReverificationTasks, emptyReadiness, jiraProject, loadRelease, planView, readinessView, type Release } from '../lib/release';
import { toIso } from '../lib/time';
import { displayNames, linkContext, linkView, siteUrl, viewerFor } from '../lib/views';
import type { LinkView, TeamContext } from '../shared/types';
import { optionalText, text, type Handlers } from './context';

/** The project as the user sees it; a project they cannot browse is reported as not found. */
async function browsable(projectKey: string) {
  const project = await jiraProject(projectKey);
  if (!project) throw new AppError('NOT_FOUND', `Project ${projectKey} was not found.`);
  return project;
}

/** Every trace link in the release scope, highest severity first, as the user may see it. With no
 *  link counted as proven the engine lists every in-scope link as a blocker, so the scope rule
 *  stays in the engine alone. */
async function traceLinks(rel: Release, site: string): Promise<LinkView[]> {
  const scope = { projectId: rel.projectId, ...(rel.fixVersion ? { fixVersion: rel.fixVersion } : {}) };
  const all = computeReadiness(scope, rel.graph.artifacts.map(engineArtifact), rel.graph.links.map(engineLink), new Map(), rel.graph.effSev);
  const byId = new Map(rel.graph.links.map((l) => [l.linkId, l]));
  const links = all.blockers.flatMap((b) => (b.type === 'link' && byId.has(b.linkId) ? [byId.get(b.linkId)!] : []));
  const viewer = await viewerFor(
    links.flatMap((l) => [l.fromIssueId, l.toIssueId]).flatMap((id) => rel.graph.byId.get(id) ?? []),
    site,
  );
  const ctx = await linkContext(links, rel.changes);
  return links.map((l) => linkView(l, viewer, ctx));
}

export const releaseResolvers: Pick<
  Handlers,
  'getReadiness' | 'getPlan' | 'createTasks' | 'getTeamContext' | 'listVersions' | 'listTraceLinks'
> = {
  async getReadiness(payload, ctx) {
    const projectKey = text(payload.projectKey, 'projectKey');
    const fixVersion = optionalText(payload.fixVersion, 'fixVersion');
    const project = await browsable(projectKey);
    const rel = await loadRelease(projectKey, fixVersion);
    return rel ? readinessView(rel, await siteUrl(ctx.siteUrl), project) : emptyReadiness(projectKey, fixVersion);
  },

  async listTraceLinks(payload, ctx) {
    const projectKey = text(payload.projectKey, 'projectKey');
    const fixVersion = optionalText(payload.fixVersion, 'fixVersion');
    await browsable(projectKey);
    const rel = await loadRelease(projectKey, fixVersion);
    return rel ? traceLinks(rel, await siteUrl(ctx.siteUrl)) : [];
  },

  async getPlan(payload, ctx) {
    const projectKey = text(payload.projectKey, 'projectKey');
    const fixVersion = optionalText(payload.fixVersion, 'fixVersion');
    const changeId = optionalText(payload.changeId, 'changeId', 64);
    const project = await browsable(projectKey);
    const rel = await loadRelease(projectKey, fixVersion);
    return rel ? (await planView(rel, await siteUrl(ctx.siteUrl), project.lead?.accountId, changeId)).items : [];
  },

  async createTasks(payload, ctx) {
    const projectKey = text(payload.projectKey, 'projectKey');
    const fixVersion = optionalText(payload.fixVersion, 'fixVersion');
    const changeId = optionalText(payload.changeId, 'changeId', 64);
    const rel = await loadRelease(projectKey, fixVersion);
    if (!rel) return { created: [], skipped: 0 };
    const { created, skipped } = await createReverificationTasks(rel, ctx.accountId, changeId);
    return { created, skipped };
  },

  async getTeamContext(payload, ctx) {
    const projectKey = text(payload.projectKey, 'projectKey');
    const project = await browsable(projectKey);
    const now = new Date();
    const cached = await getTeamCache(project.id, now);
    if (cached && !cached.stale) return cached.context;
    // Every outcome, failures included, is a status and is cached for 15 minutes (API spec 6.2).
    const context: TeamContext = ctx.cloudId
      ? await getTeamContext({
          spaceAri: jiraProjectAri(ctx.cloudId, project.id),
          ...(project.lead ? { ownerAri: userAri(project.lead.accountId) } : {}),
          now,
          resolveNames: displayNames,
        })
      : { status: 'unavailable', teams: [], members: [], fetchedAt: toIso(now), reason: 'The request did not name the site.' };
    await setTeamCache(project.id, context);
    return context;
  },

  async listVersions(payload) {
    const projectKey = text(payload.projectKey, 'projectKey');
    return (await userJira.listVersions(projectKey)).map((v) => ({ id: String(v.id), name: v.name }));
  },
};
