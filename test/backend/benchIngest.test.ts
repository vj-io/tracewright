// Status: run locally
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Hex } from '../../src/lib/token';

const m = vi.hoisted(() => ({
  tokenHash: undefined as string | undefined,
  artifacts: new Map<string, any>(),
  stored: [] as any[],
  audits: [] as any[],
  pushes: [] as any[][],
  connection: undefined as any,
  settings: { graphPublishProjects: [] as string[] },
}));

vi.mock('../../src/adapters/kvs', () => ({
  getBenchTokenHash: async () => m.tokenHash,
  getSettings: async () => m.settings,
  getGraphConnection: async () => m.connection,
}));
vi.mock('../../src/adapters/sql', () => ({
  getArtifactByKey: async (key: string) => m.artifacts.get(key),
  getArtifactsByKeys: async (keys: string[]) => keys.flatMap((key) => m.artifacts.get(key) ?? []),
  findRunByExternalId: async (testIssueId: string, externalRunId: string) =>
    m.stored.find((e) => e.testIssueId === testIssueId && e.externalRunId === externalRunId),
  insertEvidence: async (e: any) => (m.stored.push(e), true),
  appendAudit: async (a: any) => void m.audits.push(a),
}));
vi.mock('../../src/adapters/queue', () => ({
  pushRecompute: async (events: any[]) => void m.pushes.push(events),
}));

import { MAX_COVERS, MAX_RUNS_PER_CALL, handleBenchIngest } from '../../src/webtrigger/benchIngest';

const TOKEN = 'bench-token-for-tests';
const NOW = new Date('2026-12-19T06:15:00Z');
let counter = 0;
const deps = { now: () => NOW, ids: () => `ID${String(++counter).padStart(24, '0')}` };

function post(body: unknown, token: string | null = TOKEN, header = 'x-tracewright-token') {
  return {
    method: 'POST' as const,
    path: '/',
    queryParameters: {},
    headers: { 'content-type': ['application/json'], ...(token === null ? {} : { [header]: [token] }) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  };
}

const runOf = (overrides: Record<string, unknown> = {}) => ({
  externalRunId: 'bench-2026-12-19-0042',
  testKey: 'VENT-15',
  result: 'pass',
  runAt: '2026-12-19T06:12:00Z',
  reportUrl: 'https://bench.example/reports/0042',
  summary: 'Apnoea alarm raised at 28.4 s (limit 30 s)',
  ...overrides,
});

beforeEach(() => {
  counter = 0;
  m.tokenHash = sha256Hex(TOKEN);
  m.artifacts = new Map([
    ['VENT-15', { issueId: '10015', issueKey: 'VENT-15', projectId: '10000', kind: 'test', deleted: false, revision: 1 }],
    ['VENT-8', { issueId: '10008', issueKey: 'VENT-8', projectId: '10000', kind: 'requirement', deleted: false, revision: 2 }],
  ]);
  m.stored = [];
  m.audits = [];
  m.pushes = [];
  m.connection = undefined;
  m.settings = { graphPublishProjects: [] };
});
afterEach(() => vi.unstubAllEnvs());

describe('bench ingest: authentication', () => {
  it('answers 401 with an empty body and writes an audit entry for a wrong token', async () => {
    const res = await handleBenchIngest(post({ runs: [runOf()] }, 'wrong'), deps);
    expect(res).toEqual({ statusCode: 401, body: '' });
    expect(m.audits).toHaveLength(1);
    expect(m.audits[0]).toMatchObject({ action: 'BENCH_AUTH_FAILED', actor: 'bench', projectId: null });
    expect(JSON.stringify(m.audits[0])).not.toContain('wrong');
    expect(m.stored).toHaveLength(0);
  });

  it('answers 401 when no token was sent or none is set', async () => {
    expect((await handleBenchIngest(post({ runs: [runOf()] }, null), deps)).statusCode).toBe(401);
    m.tokenHash = undefined;
    expect((await handleBenchIngest(post({ runs: [runOf()] }), deps)).statusCode).toBe(401);
  });

  it('reads the header without regard to case', async () => {
    const res = await handleBenchIngest(post({ runs: [runOf()] }, TOKEN, 'X-Tracewright-Token'), deps);
    expect(res.statusCode).toBe(200);
  });
});

describe('bench ingest: validation', () => {
  it('rejects 51 runs with 400 and stores nothing', async () => {
    const runs = Array.from({ length: MAX_RUNS_PER_CALL + 1 }, (_, i) => runOf({ externalRunId: `r${i}` }));
    const res = await handleBenchIngest(post({ runs }), deps);
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body!)).toMatchObject({ error: 'VALIDATION' });
    expect(m.stored).toHaveLength(0);
  });

  it('rejects an empty run list and a malformed body with 400', async () => {
    expect((await handleBenchIngest(post({ runs: [] }), deps)).statusCode).toBe(400);
    expect((await handleBenchIngest(post('{"runs": [}'), deps)).statusCode).toBe(400);
    expect((await handleBenchIngest(post({ nothing: true }), deps)).statusCode).toBe(400);
  });

  it('rejects an unknown test for that run only', async () => {
    const res = await handleBenchIngest(
      post({ runs: [runOf({ testKey: 'VENT-999', externalRunId: 'x1' }), runOf({ testKey: 'VENT-8', externalRunId: 'x2' }), runOf()] }),
      deps,
    );
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body!)).toEqual({
      accepted: 1,
      rejected: [
        { externalRunId: 'x1', reason: 'UNKNOWN_TEST' },
        { externalRunId: 'x2', reason: 'UNKNOWN_TEST' },
      ],
    });
    expect(m.stored).toHaveLength(1);
  });

  it('rejects a runAt more than 5 minutes in the future, and accepts one 4 minutes ahead', async () => {
    const res = await handleBenchIngest(
      post({
        runs: [
          runOf({ externalRunId: 'late', runAt: '2026-12-19T06:21:00Z' }),
          runOf({ externalRunId: 'soon', runAt: '2026-12-19T06:19:00Z' }),
          runOf({ externalRunId: 'local', runAt: '2026-12-19 06:10:00' }),
        ],
      }),
      deps,
    );
    expect(JSON.parse(res.body!)).toEqual({
      accepted: 1,
      rejected: [
        { externalRunId: 'late', reason: 'RUN_AT_IN_FUTURE' },
        { externalRunId: 'local', reason: 'INVALID_RUN_AT' },
      ],
    });
  });

  it('rejects a summary over 1,000 characters and a bad result', async () => {
    const res = await handleBenchIngest(
      post({ runs: [runOf({ externalRunId: 'a', summary: 'x'.repeat(1001) }), runOf({ externalRunId: 'b', result: 'ok' })] }),
      deps,
    );
    expect(JSON.parse(res.body!).rejected).toEqual([
      { externalRunId: 'a', reason: 'SUMMARY_TOO_LONG' },
      { externalRunId: 'b', reason: 'INVALID_RUN' },
    ]);
  });
});

describe('bench ingest: covers', () => {
  it('stores declared covers by issue id; null counts as absent', async () => {
    const res = await handleBenchIngest(
      post({ runs: [runOf({ externalRunId: 'c', covers: { 'VENT-8': 2, 'VENT-15': 1 } }), runOf({ externalRunId: 'n', covers: null })] }),
      deps,
    );
    expect(JSON.parse(res.body!)).toEqual({ accepted: 2, rejected: [] });
    expect(m.stored.map((e) => e.covers)).toEqual([{ '10008': 2, '10015': 1 }, {}]);
  });

  it('accepts a run for an older revision: stored as sent, so it cannot prove the current text', async () => {
    await handleBenchIngest(post({ runs: [runOf({ covers: { 'VENT-8': 1 } })] }), deps);
    expect(m.stored[0].covers).toEqual({ '10008': 1 });
  });

  it('rejects covers that are not 1 to 50 issue keys with positive whole revisions', async () => {
    const bad = [{}, [], 'VENT-8', { 'vent-8': 2 }, { V: 2 }, { 'VENT-08': 2 }, { 'VENT-8': 0 }, { 'VENT-8': 1.5 }, { 'VENT-8': '2' }];
    const tooMany = Object.fromEntries(Array.from({ length: MAX_COVERS + 1 }, (_, i) => [`VENT-${i + 1}`, 1]));
    const runs = [...bad, tooMany].map((covers, i) => runOf({ externalRunId: `b${i}`, covers }));
    const res = await handleBenchIngest(post({ runs }), deps);
    expect(JSON.parse(res.body!)).toEqual({ accepted: 0, rejected: runs.map((r) => ({ externalRunId: r.externalRunId, reason: 'INVALID_COVERS' })) });
    expect(m.stored).toHaveLength(0);
  });

  it('rejects covers naming an item Tracewright does not trace or a revision the item has not reached', async () => {
    const fifty = Object.fromEntries(Array.from({ length: MAX_COVERS }, (_, i) => [`VENT-${i + 100}`, 1]));
    const res = await handleBenchIngest(
      post({
        runs: [
          runOf({ externalRunId: 'u', covers: { 'VENT-8': 2, 'VENT-99': 1 } }),
          runOf({ externalRunId: 'a', covers: { 'VENT-8': 3 } }),
          runOf({ externalRunId: 'f', covers: fifty }),
        ],
      }),
      deps,
    );
    expect(JSON.parse(res.body!).rejected).toEqual([
      { externalRunId: 'u', reason: 'UNKNOWN_COVERS' },
      { externalRunId: 'a', reason: 'UNKNOWN_COVERS' },
      { externalRunId: 'f', reason: 'UNKNOWN_COVERS' },
    ]);
    expect(m.stored).toHaveLength(0);
  });
});

describe('bench ingest: recording', () => {
  it('stores a run with empty covers, audits it and queues one evidence event', async () => {
    const res = await handleBenchIngest(post({ runs: [runOf()] }), deps);
    expect(res.statusCode).toBe(200);
    expect(res.headers).toEqual({ 'Content-Type': ['application/json'] });
    expect(JSON.parse(res.body!)).toEqual({ accepted: 1, rejected: [] });
    expect(m.stored[0]).toMatchObject({
      kind: 'run',
      source: 'bench',
      testIssueId: '10015',
      projectId: '10000',
      result: 'pass',
      externalRunId: 'bench-2026-12-19-0042',
      covers: {},
      runAt: '2026-12-19T06:12:00Z',
      recordedAt: '2026-12-19T06:15:00Z',
      graphStatus: 'skipped',
    });
    expect(m.audits.map((a) => a.action)).toEqual(['EVIDENCE_RECORDED']);
    expect(m.audits[0].detail).toMatchObject({ testKey: 'VENT-15', result: 'pass', source: 'bench' });
    expect(m.pushes).toEqual([[{ type: 'evidence', evidenceId: m.stored[0].evidenceId, testIssueId: '10015' }]]);
  });

  it('accepts and ignores a duplicate run', async () => {
    await handleBenchIngest(post({ runs: [runOf()] }), deps);
    const res = await handleBenchIngest(post({ runs: [runOf({ summary: 'resent' })] }), deps);
    expect(JSON.parse(res.body!)).toEqual({ accepted: 1, rejected: [] });
    expect(m.stored).toHaveLength(1);
    expect(m.pushes).toHaveLength(1);
  });

  it('marks the run pending for Teamwork Graph when the project opted in and a connection exists', async () => {
    m.connection = { connectionId: 'c', connectedAt: '2026-12-19T06:00:00Z' };
    m.settings = { graphPublishProjects: ['10000'] };
    await handleBenchIngest(post({ runs: [runOf()] }), deps);
    expect(m.stored[0].graphStatus).toBe('pending');
  });
});
