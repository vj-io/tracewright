// Status: generated, not run
// Loads the fictional VX-200 demo into Jira from a button (ER-16): a queued job, run by the
// recompute consumer as the app, with progress in seed:status. A retried job resumes from there.
import { consumerJira, JiraError, JiraRateLimitError, userJira, type JiraProject } from '../adapters/jira';
import { getSeedStatus, setSeedStatus, type SeedStatus } from '../adapters/kvs';
import { pushRecompute } from '../adapters/queue';
import * as sql from '../adapters/sql';
import { jiraLinksOf, syncIssue, textToAdf } from '../consumers/recompute';
import { AppError } from '../lib/envelope';
import { newId } from '../lib/ids';
import { toIso } from '../lib/time';
import { recordRuns } from '../webtrigger/benchIngest';
import { VX200, type SeedLink } from './vx200';

export const SEED_PROJECT = VX200.project;

// A company-managed Kanban software project gives Task, issue links and versions over REST. The
// business template is the fallback for a site where the software template is refused.
const PROJECT_TEMPLATES = [
  { projectTypeKey: 'software', projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic' },
  { projectTypeKey: 'business', projectTemplateKey: 'com.atlassian.jira-core-project-templates:jira-core-simplified-task-tracking' },
];

const LINKING_DISABLED_MESSAGE =
  'Issue linking is turned off on this site. A Jira admin can turn it on under Settings, Issues, Issue linking.';

/** Validates a seedDemo request as the user and queues the job; a running job is returned as is. */
export async function requestSeed(input: { mode: 'new' | 'existing'; projectKey?: string; accountId?: string }) {
  const current = await getSeedStatus();
  if (current?.job.state === 'running' && current.jobId) return { jobId: current.jobId };

  const { issueLinkTypes } = await userJira.getIssueLinkTypes();
  if (issueLinkTypes.length === 0) throw new AppError('LINKING_DISABLED', LINKING_DISABLED_MESSAGE);

  let projectKey: string;
  if (input.mode === 'new') {
    if (await userJira.getProject(SEED_PROJECT.key)) {
      throw new AppError(
        'VALIDATION',
        `A project with the key ${SEED_PROJECT.key} already exists. Load the demo into an existing project instead, or delete ${SEED_PROJECT.key} first.`,
      );
    }
    projectKey = SEED_PROJECT.key;
  } else {
    if (!input.projectKey) throw new AppError('VALIDATION', 'Choose the project to load the demo into.');
    const project = await userJira.getProject(input.projectKey);
    if (!project) throw new AppError('NOT_FOUND', `Project ${input.projectKey} was not found.`);
    projectKey = project.key;
  }

  const jobId = newId();
  await setSeedStatus({
    jobId,
    mode: input.mode,
    projectKey,
    projectId: '',
    createdAt: '',
    issueCount: 0,
    keyMap: {},
    idMap: {},
    linksDone: 0,
    ...(input.accountId ? { leadAccountId: input.accountId } : {}),
    job: { state: 'running', done: 0, total: VX200.artifacts.length },
  });
  await pushRecompute([{ type: 'seed', jobId }]);
  return { jobId };
}

/** The `seed` queue event. Rate limits and Jira 5xx go back to the queue; other failures end the job. */
export async function runSeed(jobId: string): Promise<void> {
  const status = await getSeedStatus();
  if (!status || status.jobId !== jobId || status.job.state !== 'running') return;
  try {
    await seed(status);
  } catch (error) {
    if (error instanceof JiraRateLimitError || (error instanceof JiraError && error.status >= 500)) throw error;
    console.error('The seeder stopped', error);
    const message =
      error instanceof AppError
        ? error.message
        : error instanceof JiraError
          ? `Jira refused a step (HTTP ${error.status}). ${error.body.slice(0, 200)}`
          : 'The seeder stopped unexpectedly. Try again.';
    const latest = (await getSeedStatus()) ?? status;
    await setSeedStatus({ ...latest, job: { ...latest.job, state: 'failed', error: message } });
  }
}

async function seed(status: SeedStatus): Promise<void> {
  const jira = consumerJira;
  const save = () => setSeedStatus(status);
  const keyMap = status.keyMap;
  const idMap = (status.idMap ??= {});

  const { issueLinkTypes } = await jira.getIssueLinkTypes();
  if (issueLinkTypes.length === 0) throw new AppError('LINKING_DISABLED', LINKING_DISABLED_MESSAGE);
  const linkType = issueLinkTypes.find((t) => t.name === 'Relates') ?? issueLinkTypes[0];

  let project = await jira.getProject(status.projectKey);
  if (!project) {
    if (status.mode !== 'new') throw new AppError('NOT_FOUND', `Project ${status.projectKey} was not found.`);
    await createProject(status.leadAccountId);
    project = await jira.getProject(SEED_PROJECT.key);
    if (!project) throw new AppError('INTERNAL', `Project ${SEED_PROJECT.key} was created but cannot be read.`);
  }
  status.projectId = String(project.id);
  await save();
  const issueType = standardIssueType(project);

  const versions = await jira.listVersions(status.projectId);
  if (!versions.some((v) => v.name === VX200.fixVersion)) await jira.createVersion(status.projectId, VX200.fixVersion);

  // Issues one at a time in file order, so a fresh project gets the keys in names.json.
  for (const a of VX200.artifacts) {
    if (keyMap[a.ref]) continue;
    const labels = [VX200.kindLabels[a.kind], ...(a.severity ? [VX200.severityLabels[String(a.severity) as '1' | '2' | '3']] : [])];
    const created = await jira.createIssue({
      project: { id: status.projectId },
      issuetype: { id: issueType.id },
      summary: a.summary,
      description: textToAdf(a.description),
      labels,
      ...(a.fixVersion ? { fixVersions: [{ name: a.fixVersion }] } : {}),
    });
    keyMap[a.ref] = created.key;
    idMap[a.ref] = String(created.id);
    status.job.done = Object.keys(keyMap).length;
    await save();
  }

  const firstThisRun = status.linksDone ?? 0;
  for (let i = firstThisRun; i < VX200.links.length; i++) {
    const link = VX200.links[i];
    // The link may exist already when the last run stopped between creating it and saving progress.
    if (i !== firstThisRun || !(await linked(idMap[link.dependent], idMap[link.dependedOn]))) {
      await createLink(status, linkType.name, link);
    }
    status.linksDone = i + 1;
    await save();
  }

  // Register through the same code path as product events: items, trace links, baselines.
  for (const a of VX200.artifacts) await syncIssue(idMap[a.ref]);

  await recordRuns(
    VX200.evidence.map((r) => ({
      projectId: status.projectId,
      testIssueId: idMap[r.test],
      result: r.result,
      source: 'seed' as const,
      externalRunId: r.externalRunId,
      reportUrl: null,
      summary: `Seed run ${r.externalRunId} from the fictional VX-200 demo data.`,
      runAt: r.runAt,
      actorAccountId: null,
    })),
  );

  const now = toIso(new Date());
  status.createdAt = now;
  status.issueCount = VX200.artifacts.length;
  status.job = { state: 'done', done: VX200.artifacts.length, total: VX200.artifacts.length };
  await save();
  await sql.appendAudit({
    auditId: newId(),
    projectId: status.projectId,
    at: now,
    actor: status.leadAccountId ?? 'app',
    action: 'SEED_LOADED',
    target: status.projectKey,
    detail: { mode: status.mode, keyMap },
  });
  await pushRecompute([{ type: 'resync', projectId: status.projectId }]);
}

async function createProject(leadAccountId: string | undefined) {
  for (const [i, template] of PROJECT_TEMPLATES.entries()) {
    try {
      return await consumerJira.createProject({
        key: SEED_PROJECT.key,
        name: SEED_PROJECT.name,
        leadAccountId,
        assigneeType: 'UNASSIGNED',
        ...template,
      });
    } catch (error) {
      const last = i === PROJECT_TEMPLATES.length - 1;
      if (!(error instanceof JiraError) || error.status !== 400 || last) throw error;
    }
  }
}

/** The first standard (not sub-task, not epic) issue type, Task when the project has it. */
function standardIssueType(project: JiraProject) {
  const standard = (project.issueTypes ?? []).filter((t) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
  const type = standard.find((t) => t.name === 'Task') ?? standard[0];
  if (!type) throw new AppError('VALIDATION', `Project ${project.key} has no standard issue type to create the demo items with.`);
  return type;
}

async function linked(fromId: string, toId: string): Promise<boolean> {
  const issue = await consumerJira.getIssue(fromId);
  return !!issue && jiraLinksOf(issue).some((l) => l.sourceIssueId === toId || l.destinationIssueId === toId);
}

/**
 * Creates dependent → depended-on. The first link created also checks how this site reports link
 * ends; when they read the other way round, it is re-created and later links are swapped too, so
 * `derives` keeps its direction (docs/spikes.md).
 */
async function createLink(status: SeedStatus, typeName: string, link: SeedLink) {
  const idMap = status.idMap!;
  const dependent = status.keyMap[link.dependent];
  const dependedOn = status.keyMap[link.dependedOn];
  const create = (swap: boolean) =>
    swap ? consumerJira.createIssueLink(typeName, dependent, dependedOn) : consumerJira.createIssueLink(typeName, dependedOn, dependent);
  await create(status.linkSwap === true);
  if (status.linkSwap !== undefined) return;

  const issue = await consumerJira.getIssue(idMap[link.dependent]);
  const found = issue
    ? jiraLinksOf(issue).find((l) => [l.sourceIssueId, l.destinationIssueId].includes(idMap[link.dependedOn]))
    : undefined;
  status.linkSwap = !!found && found.sourceIssueId !== idMap[link.dependent];
  if (status.linkSwap && found) {
    await consumerJira.deleteIssueLink(found.id);
    await create(true);
  }
}
