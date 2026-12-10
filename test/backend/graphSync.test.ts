// Status: generated, not run
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EvidenceRecord } from '../../src/adapters/sql';

const m = vi.hoisted(() => ({
  rows: [] as any[],
  statuses: [] as [string, string, string | null][],
  audits: [] as any[],
  connection: undefined as undefined | { connectionId: string; connectedAt: string },
  settings: { graphPublishProjects: ['10000'] } as any,
  artifacts: new Map<string, { issueKey: string }>(),
  setObjects: vi.fn(),
  pushes: [] as any[],
  kvsSet: vi.fn(),
  kvsDelete: vi.fn(),
}));

vi.mock('../../src/adapters/sql', () => ({
  listEvidenceForGraph: vi.fn(async (statuses: string[]) => m.rows.filter((r) => statuses.includes(r.graphStatus))),
  setEvidenceGraphStatus: vi.fn(async (id: string, status: string, ext: string | null) => void m.statuses.push([id, status, ext])),
  getArtifact: vi.fn(async (id: string) => m.artifacts.get(id)),
  appendAudit: vi.fn(async (entry: unknown) => void m.audits.push(entry)),
}));
vi.mock('../../src/adapters/kvs', () => ({
  getGraphConnection: vi.fn(async () => m.connection),
  setGraphConnection: m.kvsSet,
  deleteGraphConnection: m.kvsDelete,
  getSettings: vi.fn(async () => m.settings),
}));
vi.mock('../../src/adapters/jira', () => ({
  consumerJira: { getServerInfo: async () => ({ baseUrl: 'https://example.atlassian.net' }) },
}));
vi.mock('../../src/adapters/queue', () => ({
  pushGraphSync: vi.fn(async (body: unknown) => void m.pushes.push(body)),
  retryLater: (seconds: number) => ({ retryLater: seconds }),
}));
vi.mock('@forge/teamwork-graph', () => ({ graph: { setObjects: m.setObjects } }));

import { graphSync } from '../../src/consumers/graphSync';
import { onConnectionChange } from '../../src/connector/onConnectionChange';

function run(overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return {
    evidenceId: 'E1',
    projectId: '10000',
    kind: 'run',
    testIssueId: '10015',
    linkId: null,
    result: 'pass',
    source: 'bench',
    externalRunId: 'bench-1',
    reportUrl: null,
    summary: 'Alarm at 28.4 s',
    covers: { '10015': 1, '10008': 2 },
    actorAccountId: null,
    runAt: '2026-12-19T06:12:00Z',
    recordedAt: '2026-12-19T06:12:04Z',
    graphStatus: 'pending',
    graphExternalId: null,
    ...overrides,
  };
}

const event = (type: string) => ({ body: { type }, queueName: 'tw-graph-sync', jobId: 'j', eventId: 'e' });

beforeEach(() => {
  m.rows = [];
  m.statuses = [];
  m.audits = [];
  m.pushes = [];
  m.connection = { connectionId: 'conn-1', connectedAt: '2026-12-19T06:00:00Z' };
  m.settings = { graphPublishProjects: ['10000'] };
  m.artifacts = new Map([
    ['10015', { issueKey: 'VENT-15' }],
    ['10008', { issueKey: 'VENT-8' }],
  ]);
  m.setObjects.mockReset();
  m.kvsSet.mockReset();
  m.kvsDelete.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe('graphSync', () => {
  it('marks runs skipped when no connection exists, and publishes nothing', async () => {
    m.connection = undefined;
    m.rows = [run()];
    await graphSync(event('evidence'));
    expect(m.statuses).toEqual([['E1', 'skipped', null]]);
    expect(m.setObjects).not.toHaveBeenCalled();
  });

  it('marks runs of projects that did not opt in as skipped', async () => {
    m.rows = [run({ projectId: '20000' })];
    await graphSync(event('evidence'));
    expect(m.statuses).toEqual([['E1', 'skipped', null]]);
  });

  it('honours TW_GRAPH_PUBLISH_ENABLED=false', async () => {
    vi.stubEnv('TW_GRAPH_PUBLISH_ENABLED', 'false');
    m.rows = [run()];
    await graphSync(event('evidence'));
    expect(m.statuses).toEqual([['E1', 'skipped', null]]);
  });

  it('publishes stamped runs and records accepted and rejected with an audit entry each', async () => {
    m.rows = [run(), run({ evidenceId: 'E2', externalRunId: 'bench-2' })];
    m.setObjects.mockResolvedValue({
      success: true,
      results: {
        accepted: [{ entityType: 'atlassian:document', entityId: { id: 'tw-evidence-E1' } }],
        rejected: [{ key: { entityType: 'atlassian:document', entityId: { id: 'tw-evidence-E2' } }, errors: [{ key: 'x', message: 'no' }] }],
      },
    });
    const result = await graphSync(event('evidence'));
    expect(result).toBeUndefined();
    const [request] = m.setObjects.mock.calls[0];
    expect(request.connectionId).toBe('conn-1');
    expect(request.objects[0].associations.set[0].values).toEqual(['VENT-15', 'VENT-8']);
    expect(m.statuses).toEqual([
      ['E1', 'accepted', 'tw-evidence-E1'],
      ['E2', 'rejected', 'tw-evidence-E2'],
    ]);
    expect(m.audits.map((a) => [a.action, a.target, a.detail.status])).toEqual([
      ['GRAPH_PUBLISHED', 'E1', 'accepted'],
      ['GRAPH_PUBLISHED', 'E2', 'rejected'],
    ]);
    expect(m.audits[1].detail.reason).toBe('x: no');
  });

  it('leaves runs pending until recompute has stamped covers', async () => {
    m.rows = [run({ covers: {} })];
    await graphSync(event('evidence'));
    expect(m.setObjects).not.toHaveBeenCalled();
    expect(m.statuses).toEqual([]);
  });

  it('asks the queue to retry when the call fails, without changing statuses', async () => {
    m.rows = [run()];
    m.setObjects.mockResolvedValue({ success: false, error: 'busy' });
    expect(await graphSync(event('evidence'))).toEqual({ retryLater: 60 });
    expect(m.statuses).toEqual([]);
  });

  it('includes skipped runs on a full resync', async () => {
    m.rows = [run({ graphStatus: 'skipped' })];
    m.setObjects.mockResolvedValue({
      success: true,
      results: { accepted: [{ entityType: 'atlassian:document', entityId: { id: 'tw-evidence-E1' } }] },
    });
    await graphSync(event('resync'));
    expect(m.statuses).toEqual([['E1', 'accepted', 'tw-evidence-E1']]);
  });
});

describe('onConnectionChange', () => {
  it('stores the connection and queues a full sync on CREATED and UPDATED', async () => {
    await onConnectionChange({ action: 'CREATED', connectionId: 'conn-9' });
    expect(m.kvsSet).toHaveBeenCalledWith({ connectionId: 'conn-9', connectedAt: expect.stringMatching(/Z$/) });
    expect(m.pushes).toEqual([{ type: 'resync' }]);
    await onConnectionChange({ payload: { action: 'UPDATED', connectionId: 'conn-9' } });
    expect(m.kvsSet).toHaveBeenCalledTimes(2);
  });

  it('removes the connection on DELETED', async () => {
    await onConnectionChange({ action: 'DELETED', connectionId: 'conn-9' });
    expect(m.kvsDelete).toHaveBeenCalledTimes(1);
    expect(m.pushes).toEqual([]);
  });
});
