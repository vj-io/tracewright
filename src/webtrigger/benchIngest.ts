// Status: run locally
// Bench ingest web trigger (API spec 4). The URL is public, so the token is the only gate:
// its SHA-256 is compared in constant time with bench:tokenHash, and failures say nothing.
import type { WebTriggerRequest, WebTriggerResponse } from '@forge/api';
import { getBenchTokenHash, getGraphConnection, getSettings } from '../adapters/kvs';
import { appendAudit, findRunByExternalId, getArtifactByKey, getArtifactsByKeys, insertEvidence } from '../adapters/sql';
import type { EvidenceResult, EvidenceSource, GraphStatus } from '../adapters/sql';
import { pushRecompute } from '../adapters/queue';
import { newId, type IdGenerator } from '../lib/ids';
import { isIsoInstant, toIso } from '../lib/time';
import { sha256Hex, tokensEqual } from '../lib/token';

export const MAX_RUNS_PER_CALL = 50;
export const MAX_SUMMARY_LENGTH = 1000;
export const MAX_COVERS = 50;
const MAX_FUTURE_MS = 5 * 60_000;
const TOKEN_HEADER = 'x-tracewright-token';

export type Deps = { now: () => Date; ids: IdGenerator };
const defaultDeps: Deps = { now: () => new Date(), ids: newId };

// ---------- shared with simulateBenchRun ----------

export type RunInput = {
  projectId: string;
  testIssueId: string;
  /** For the audit entry, which names issues by key. */
  testKey: string;
  result: EvidenceResult;
  source: EvidenceSource;
  externalRunId: string | null;
  reportUrl: string | null;
  summary: string;
  runAt: string;
  /** The person who pressed "Simulate bench run"; null for the bench. */
  actorAccountId: string | null;
  /** Issue id to the revision the run tested, as the bench declared it. */
  covers?: Record<string, number>;
};

/**
 * Stores runs as evidence and queues one recompute event per new run. A run whose test and
 * external run id are already stored is skipped. Without declared `covers`, recompute stamps the
 * revisions the test was written for (engine spec 6); declared ones are kept as sent.
 */
export async function recordRuns(runs: RunInput[], deps: Deps = defaultDeps): Promise<{ evidenceId: string; duplicate: boolean }[]> {
  const [settings, connection] = await Promise.all([getSettings(), getGraphConnection()]);
  const publishOn = process.env.TW_GRAPH_PUBLISH_ENABLED !== 'false' && connection !== undefined;
  const recordedAt = toIso(deps.now());
  const results: { evidenceId: string; duplicate: boolean }[] = [];
  const events: { type: 'evidence'; evidenceId: string; testIssueId: string }[] = [];

  for (const run of runs) {
    const existing = run.externalRunId ? await findRunByExternalId(run.testIssueId, run.externalRunId) : undefined;
    if (existing) {
      results.push({ evidenceId: existing.evidenceId, duplicate: true });
      continue;
    }
    const evidenceId = deps.ids();
    const graphStatus: GraphStatus = publishOn && settings.graphPublishProjects.includes(run.projectId) ? 'pending' : 'skipped';
    const inserted = await insertEvidence({
      evidenceId,
      projectId: run.projectId,
      kind: 'run',
      testIssueId: run.testIssueId,
      linkId: null,
      result: run.result,
      source: run.source,
      externalRunId: run.externalRunId,
      reportUrl: run.reportUrl,
      summary: run.summary,
      covers: run.covers ?? {},
      actorAccountId: run.actorAccountId,
      runAt: run.runAt,
      recordedAt,
      graphStatus,
      graphExternalId: null,
    });
    // A concurrent request may have stored the same run between the lookup and the insert.
    if (!inserted) {
      results.push({ evidenceId, duplicate: true });
      continue;
    }
    await appendAudit({
      auditId: deps.ids(),
      projectId: run.projectId,
      at: recordedAt,
      actor: run.actorAccountId ?? (run.source === 'bench' ? 'bench' : 'app'),
      action: 'EVIDENCE_RECORDED',
      target: evidenceId,
      detail: {
        testKey: run.testKey,
        testIssueId: run.testIssueId,
        result: run.result,
        source: run.source,
        externalRunId: run.externalRunId,
        summary: run.summary,
      },
    });
    results.push({ evidenceId, duplicate: false });
    events.push({ type: 'evidence', evidenceId, testIssueId: run.testIssueId });
  }
  if (events.length > 0) await pushRecompute(events);
  return results;
}

// ---------- the web trigger ----------

type Rejection = { externalRunId: string | null; reason: string };

const json = (statusCode: number, body: unknown): WebTriggerResponse => ({
  statusCode,
  headers: { 'Content-Type': ['application/json'] },
  body: JSON.stringify(body),
});

export async function benchIngest(request: WebTriggerRequest): Promise<WebTriggerResponse> {
  return handleBenchIngest(request, defaultDeps);
}

export async function handleBenchIngest(request: WebTriggerRequest, deps: Deps): Promise<WebTriggerResponse> {
  try {
    if (!(await authorised(request))) {
      await appendAudit({
        auditId: deps.ids(),
        projectId: null,
        at: toIso(deps.now()),
        actor: 'bench',
        action: 'BENCH_AUTH_FAILED',
        target: 'tw-bench-ingest',
        detail: {},
      });
      return { statusCode: 401, body: '' };
    }

    const runs = parseRuns(request.body);
    if (typeof runs === 'string') return json(400, { error: 'VALIDATION', message: runs });

    const rejected: Rejection[] = [];
    const valid: RunInput[] = [];
    for (const raw of runs) {
      const checked = checkRun(raw, deps.now());
      if ('reason' in checked) {
        rejected.push(checked);
        continue;
      }
      const test = await getArtifactByKey(checked.testKey);
      if (!test || test.kind !== 'test' || test.deleted) {
        rejected.push({ externalRunId: checked.externalRunId, reason: 'UNKNOWN_TEST' });
        continue;
      }
      const covers = checked.covers ? await coversById(checked.covers) : undefined;
      if (covers === null) {
        rejected.push({ externalRunId: checked.externalRunId, reason: 'UNKNOWN_COVERS' });
        continue;
      }
      valid.push({
        projectId: test.projectId,
        testIssueId: test.issueId,
        testKey: test.issueKey,
        result: checked.result,
        source: 'bench',
        externalRunId: checked.externalRunId,
        reportUrl: checked.reportUrl,
        summary: checked.summary,
        runAt: toIso(new Date(checked.runAt)),
        actorAccountId: null,
        ...(covers ? { covers } : {}),
      });
    }
    await recordRuns(valid, deps);
    // Duplicates count as accepted: the bench may safely resend a batch.
    return json(200, { accepted: valid.length, rejected });
  } catch (error) {
    console.error('Bench ingest failed', error);
    return json(500, { error: 'INTERNAL', message: 'The run could not be stored. Send it again later.' });
  }
}

async function authorised(request: WebTriggerRequest): Promise<boolean> {
  const name = Object.keys(request.headers ?? {}).find((h) => h.toLowerCase() === TOKEN_HEADER);
  const token = name ? request.headers[name]?.[0] : undefined;
  const stored = await getBenchTokenHash();
  if (!token || !stored) return false;
  return tokensEqual(sha256Hex(token), stored);
}

/** The runs array, or a message saying why the body as a whole is refused. */
function parseRuns(body: string): unknown[] | string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return 'The body is not valid JSON.';
  }
  const runs = (parsed as { runs?: unknown })?.runs;
  if (!Array.isArray(runs)) return 'The body must be an object with a "runs" array.';
  if (runs.length < 1 || runs.length > MAX_RUNS_PER_CALL) return `Send between 1 and ${MAX_RUNS_PER_CALL} runs per call.`;
  return runs;
}

/**
 * Declared covers keyed by issue id, or null when a key is not a live item or names a revision
 * the item has not reached (that run would prove a later text it never tested).
 */
async function coversById(byKey: Record<string, number>): Promise<Record<string, number> | null> {
  const items = new Map((await getArtifactsByKeys(Object.keys(byKey))).map((a) => [a.issueKey, a]));
  const covers: Record<string, number> = {};
  for (const [key, revision] of Object.entries(byKey)) {
    const item = items.get(key);
    if (!item || revision > item.revision) return null;
    covers[item.issueId] = revision;
  }
  return covers;
}

type CheckedRun = {
  externalRunId: string;
  testKey: string;
  result: EvidenceResult;
  runAt: string;
  reportUrl: string | null;
  summary: string;
  covers?: Record<string, number>;
};

const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]+-[1-9]\d*$/; // Jira: a project key of 2 or more characters, a number

/** 1 to MAX_COVERS entries of issue key to a positive whole revision. */
const validCovers = (c: unknown): c is Record<string, number> =>
  typeof c === 'object' &&
  c !== null &&
  !Array.isArray(c) &&
  Object.keys(c).length >= 1 &&
  Object.keys(c).length <= MAX_COVERS &&
  Object.entries(c).every(([key, rev]) => key.length <= 64 && ISSUE_KEY_RE.test(key) && Number.isSafeInteger(rev) && rev > 0);

/** Field checks for one run. Column sizes come from the data model. */
function checkRun(raw: unknown, now: Date): CheckedRun | Rejection {
  const r = (raw ?? {}) as Record<string, unknown>;
  const externalRunId = typeof r.externalRunId === 'string' ? r.externalRunId : null;
  const reject = (reason: string): Rejection => ({ externalRunId, reason });
  if (
    !externalRunId ||
    externalRunId.length > 128 ||
    typeof r.testKey !== 'string' ||
    r.testKey.length > 64 ||
    (r.result !== 'pass' && r.result !== 'fail') ||
    (r.reportUrl !== undefined && r.reportUrl !== null && (typeof r.reportUrl !== 'string' || r.reportUrl.length > 1024)) ||
    (r.summary !== undefined && typeof r.summary !== 'string')
  ) {
    return reject('INVALID_RUN');
  }
  if (typeof r.runAt !== 'string' || !isIsoInstant(r.runAt)) return reject('INVALID_RUN_AT');
  if (Date.parse(r.runAt) > now.getTime() + MAX_FUTURE_MS) return reject('RUN_AT_IN_FUTURE');
  const summary = (r.summary as string | undefined) ?? '';
  if (summary.length > MAX_SUMMARY_LENGTH) return reject('SUMMARY_TOO_LONG');
  const covers = r.covers ?? undefined; // null counts as absent, as for reportUrl
  if (covers !== undefined && !validCovers(covers)) return reject('INVALID_COVERS');
  return {
    externalRunId,
    testKey: r.testKey,
    result: r.result,
    runAt: r.runAt,
    reportUrl: (r.reportUrl as string | null | undefined) ?? null,
    summary,
    ...(covers ? { covers } : {}),
  };
}
