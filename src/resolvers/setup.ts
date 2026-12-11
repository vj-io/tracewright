// Status: run locally
// Setup page resolvers (Jira admin only): state, demo seed, re-index, bench, settings, project list.
import { getAppContext, webTrigger } from '@forge/api';
import { userJira } from '../adapters/jira';
import {
  getBenchTokenHash,
  getLastRecompute,
  getGraphConnection,
  getSchemaVersion,
  getSeedStatus,
  getSettings,
  getTeamCache,
  saveSettings,
  setBenchTokenHash,
} from '../adapters/kvs';
import { pushRecompute } from '../adapters/queue';
import * as sql from '../adapters/sql';
import { AppError } from '../lib/envelope';
import { unprocessedRuns } from '../lib/release';
import { newId } from '../lib/ids';
import { toIso } from '../lib/time';
import { newToken, sha256Hex } from '../lib/token';
import { requestSeed } from '../seed/seeder';
import type { Kind, Settings } from '../shared/types';
import { MAX_SUMMARY_LENGTH, recordRuns } from '../webtrigger/benchIngest';
import { optionalText, requireAdmin, text, type Handlers } from './context';

const BENCH_TRIGGER = 'tw-bench-ingest';
const KINDS: Kind[] = ['requirement', 'hazard', 'control', 'test'];

async function audit(projectId: string | null, actor: string, action: string, target: string, detail: Record<string, unknown>) {
  await sql.appendAudit({ auditId: newId(), projectId, at: toIso(new Date()), actor, action, target, detail });
}

function appVersion(): string {
  try {
    return getAppContext().appVersion;
  } catch {
    return 'unknown';
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Settings exactly as the Settings type says; anything else is VALIDATION with the field named. */
export function validateSettings(input: unknown): Settings {
  const bad = (what: string) => new AppError('VALIDATION', `Settings: ${what}.`);
  if (!isRecord(input)) throw bad('expected an object');
  // Jira labels cannot contain spaces.
  const label = (v: unknown, what: string) => {
    if (typeof v === 'string' && v.trim() === '') throw bad(`${what} is empty`);
    if (typeof v !== 'string' || !/^[^\s]{1,255}$/.test(v.trim())) throw bad(`${what} must be one label without spaces`);
    return v.trim();
  };
  const names = (v: unknown, what: string) => {
    if (!Array.isArray(v) || v.some((s) => typeof s !== 'string' || s.trim() === '' || s.length > 255)) {
      throw bad(`${what} must be a list of names`);
    }
    return (v as string[]).map((s) => s.trim());
  };
  const dropBlank = (v: unknown) => (Array.isArray(v) ? v.filter((s) => typeof s !== 'string' || s.trim() !== '') : v);
  const group = (v: unknown, what: string) => {
    if (!isRecord(v)) throw bad(`${what} is missing`);
    return v;
  };
  const kindLabels = group(input.kindLabels, 'kindLabels');
  const kindIssueTypes = group(input.kindIssueTypes, 'kindIssueTypes');
  const severityLabels = group(input.severityLabels, 'severityLabels');
  const protectedTerms = group(input.protectedTerms ?? {}, 'protectedTerms');
  for (const flag of ['independenceRule', 'postImpactRecord'] as const) {
    if (typeof input[flag] !== 'boolean') throw bad(`${flag} must be true or false`);
  }
  const settings: Settings = {
    kindLabels: Object.fromEntries(KINDS.map((k) => [k, label(kindLabels[k], `the ${k} label`)])) as Record<Kind, string>,
    // Empty entries (from "Test, , Story" in the mapping form) are dropped; an empty list means any type with the label.
    kindIssueTypes: Object.fromEntries(
      KINDS.map((k) => [k, names(dropBlank(kindIssueTypes[k]), `the ${k} issue types`)]),
    ) as Record<Kind, string[]>,
    severityLabels: {
      '1': label(severityLabels['1'], 'the severity 1 label'),
      '2': label(severityLabels['2'], 'the severity 2 label'),
      '3': label(severityLabels['3'], 'the severity 3 label'),
    },
    independenceRule: input.independenceRule as boolean,
    postImpactRecord: input.postImpactRecord as boolean,
    graphPublishProjects: names(input.graphPublishProjects ?? [], 'graphPublishProjects'),
    protectedTerms: Object.fromEntries(Object.entries(protectedTerms).map(([key, terms]) => [key, names(terms, `the protected terms of ${key}`)])),
  };
  const labels = [...Object.values(settings.kindLabels), ...Object.values(settings.severityLabels)];
  // kindOf matches labels ignoring case, so labels that differ only in case collide.
  if (new Set(labels.map((l) => l.toLowerCase())).size !== labels.length) throw bad('each kind and severity needs its own label');
  if (settings.graphPublishProjects.some((id) => !/^\d+$/.test(id))) throw bad('graphPublishProjects holds project ids');
  return settings;
}

export const setupResolvers: Pick<
  Handlers,
  'getSetup' | 'seedDemo' | 'reindexProject' | 'simulateBenchRun' | 'rotateBenchToken' | 'saveSettings' | 'listProjects'
> = {
  async getSetup() {
    await requireAdmin();
    const [schemaVersion, settings, seed, connection, tokenHash, published, url, lastRecomputeAt] = await Promise.all([
      getSchemaVersion(),
      getSettings(),
      getSeedStatus(),
      getGraphConnection(),
      getBenchTokenHash(),
      sql.countEvidenceByGraphStatus(),
      webTrigger.getUrl(BENCH_TRIGGER),
      getLastRecompute(),
    ]);
    const read = seed?.projectId ? ((await getTeamCache(seed.projectId, new Date()))?.context ?? null) : null;
    const runsProcessing = seed?.job.state === 'done' ? await unprocessedRuns(await sql.listArtifacts(seed.projectId)) : 0;
    return {
      schemaVersion,
      ...(seed?.job.state === 'done'
        ? {
            seed: {
              projectKey: seed.projectKey,
              issueCount: seed.issueCount,
              keyMap: seed.keyMap,
              createdAt: seed.createdAt,
              ...(runsProcessing ? { runsProcessing } : {}),
            },
          }
        : {}),
      ...(seed ? { seedJob: seed.job } : {}),
      settings,
      bench: { url, tokenSet: !!tokenHash },
      graph: {
        read,
        connection: connection ? { connected: true, connectedAt: connection.connectedAt } : { connected: false },
        published,
      },
      health: { ...(lastRecomputeAt ? { lastRecomputeAt } : {}), appVersion: appVersion() },
    };
  },

  async seedDemo(payload, ctx) {
    await requireAdmin();
    if (payload.mode !== 'new' && payload.mode !== 'existing') throw new AppError('VALIDATION', 'mode must be new or existing.');
    const projectKey = payload.mode === 'existing' ? text(payload.projectKey, 'projectKey') : undefined;
    return requestSeed({ mode: payload.mode, projectKey, accountId: ctx.accountId });
  },

  async reindexProject(payload, ctx) {
    await requireAdmin();
    const projectKey = text(payload.projectKey, 'projectKey');
    const project = await userJira.getProject(projectKey);
    if (!project) throw new AppError('NOT_FOUND', `Project ${projectKey} was not found.`);
    const jobId = newId();
    await pushRecompute([{ type: 'resync', projectId: String(project.id) }]);
    await audit(String(project.id), ctx.accountId, 'REINDEXED', project.key, { jobId });
    return { jobId };
  },

  async simulateBenchRun(payload, ctx) {
    await requireAdmin();
    const testKey = text(payload.testKey, 'testKey');
    if (payload.result !== 'pass' && payload.result !== 'fail') throw new AppError('VALIDATION', 'result must be pass or fail.');
    const tested = payload.tested ?? 'current';
    if (tested !== 'current' && tested !== 'written') throw new AppError('VALIDATION', 'tested must be current or written.');
    const summary = optionalText(payload.summary, 'summary', MAX_SUMMARY_LENGTH);
    const test = await sql.getArtifactByKey(testKey);
    if (!test || test.kind !== 'test') throw new AppError('VALIDATION', `${testKey} is not a test that Tracewright traces.`);
    // A simulated run proves links, so it is accepted only in the demo project; elsewhere proof needs a real bench run.
    if ((await getSeedStatus())?.projectId !== test.projectId)
      throw new AppError('VALIDATION', `Simulated runs are accepted only for tests in the demo project. Post a real run of ${test.issueKey} to the bench web trigger.`);
    // "current": a bench that tested the current text, so the run declares the current revisions of the test and
    // every item it verifies. "written": a bench that names no revision, so recompute stamps the text the test was
    // written for, as for a real run without covers (engine spec 6).
    const targets = (await sql.listLinksForIssue(test.issueId)).filter((l) => l.linkType === 'verifies' && l.fromIssueId === test.issueId);
    const covers =
      tested === 'current'
        ? Object.fromEntries([test, ...(await sql.getArtifacts(targets.map((l) => l.toIssueId)))].map((a) => [a.issueId, a.revision]))
        : undefined;
    // The bench's own code path, so a simulated run is stored like a real one; its source stays "simulated" and every screen shows it.
    const [stored] = await recordRuns([
      {
        projectId: test.projectId,
        testIssueId: test.issueId,
        testKey: test.issueKey,
        result: payload.result,
        source: 'simulated',
        externalRunId: null,
        reportUrl: null,
        summary: summary ?? `Simulated ${payload.result === 'pass' ? 'passing' : 'failing'} run from the Setup page.`,
        runAt: toIso(new Date()),
        actorAccountId: ctx.accountId,
        ...(covers ? { covers } : {}),
      },
    ]);
    return { evidenceId: stored.evidenceId };
  },

  async rotateBenchToken(_payload, ctx) {
    await requireAdmin();
    const token = newToken();
    await setBenchTokenHash(sha256Hex(token));
    await audit(null, ctx.accountId, 'BENCH_TOKEN_ROTATED', BENCH_TRIGGER, {});
    return { token, url: await webTrigger.getUrl(BENCH_TRIGGER) };
  },

  async saveSettings(payload, ctx) {
    await requireAdmin();
    const next = validateSettings(payload.settings);
    const before = await getSettings();
    const changed = (Object.keys(next) as (keyof Settings)[]).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(next[k]));
    await saveSettings(next);
    await audit(null, ctx.accountId, 'SETTINGS_CHANGED', 'settings', { changed });
    return next;
  },

  async listProjects() {
    return (await userJira.searchProjects()).map((p) => ({ id: String(p.id), key: p.key, name: p.name }));
  },
};
