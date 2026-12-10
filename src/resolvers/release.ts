// Status: generated, not run
// Project page resolvers: readiness, the re-verification plan, tasks, team context and versions.
// getTeamContext is the only caller of Teamwork Graph in the app (ER-04).
import { userJira } from '../adapters/jira';
import { getTeamCache, setTeamCache } from '../adapters/kvs';
import { getTeamContext, jiraProjectAri, userAri } from '../adapters/twg';
import { AppError } from '../lib/envelope';
import { createReverificationTasks, emptyReadiness, jiraProject, loadRelease, planView, readinessView } from '../lib/release';
import { toIso } from '../lib/time';
import { displayNames, siteUrl } from '../lib/views';
import type { TeamContext } from '../shared/types';
import { optionalText, text, type Handlers } from './context';

/** The project as the user sees it; a project they cannot browse is reported as not found. */
async function browsable(projectKey: string) {
  const project = await jiraProject(projectKey);
  if (!project) throw new AppError('NOT_FOUND', `Project ${projectKey} was not found.`);
  return project;
}

export const releaseResolvers: Pick<Handlers, 'getReadiness' | 'getPlan' | 'createTasks' | 'getTeamContext' | 'listVersions'> = {
  async getReadiness(payload, ctx) {
    const projectKey = text(payload.projectKey, 'projectKey');
    const fixVersion = optionalText(payload.fixVersion, 'fixVersion');
    const project = await browsable(projectKey);
    const rel = await loadRelease(projectKey, fixVersion);
    return rel ? readinessView(rel, await siteUrl(ctx.siteUrl), project) : emptyReadiness(projectKey, fixVersion);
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
