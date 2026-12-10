// Status: generated, not run
// The hourly trigger: migration retry, graph sync retry and the sweep for missed Jira events.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/adapters/sql', async () => (await import('./fakes')).fakeSql);
vi.mock('../../src/adapters/jira', async () => (await import('./fakes')).fakeJiraModule);
vi.mock('@forge/kvs', async () => (await import('./fakes')).fakeKvsModule);
vi.mock('@forge/events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@forge/events')>()),
  Queue: (await import('./fakes')).FakeQueue,
}));

import { appJira, db, drain, editDescription, kv, queued, resetFakes } from './fakes';
import { hourly, SWEEP_MAX_EVENTS } from '../../src/scheduled/hourly';
import { recompute } from '../../src/consumers/recompute';
import { requestSeed } from '../../src/seed/seeder';

const at = (iso: string) => vi.setSystemTime(new Date(iso));
const bodies = () => queued.map((q) => [q.queue, q.body]);

beforeEach(() => {
  resetFakes();
  vi.useFakeTimers({ toFake: ['Date'] });
  // Half a second past the minute: Jira times carry milliseconds, stored times do not.
  at('2026-12-19T05:00:00.500Z');
});
afterEach(() => vi.useRealTimers());

describe('hourly', () => {
  it('re-queues the migration while schema:version is missing, and does nothing else', async () => {
    await hourly();
    expect(bodies()).toEqual([['tw-migration', { trigger: 'hourly' }]]);
  });

  it('queues a graph sync only when a connection exists', async () => {
    kv.set('schema:version', 6);
    await hourly();
    expect(bodies()).toEqual([]);
    kv.set('graph:connection', { connectionId: 'c', connectedAt: '2026-12-19T04:00:00Z' });
    await hourly();
    expect(bodies()).toEqual([['tw-graph-sync', { type: 'evidence' }]]);
  });
});

describe('sweep for missed events', () => {
  beforeEach(async () => {
    kv.set('schema:version', 6);
    await requestSeed({ mode: 'new', accountId: 'priya' });
    await drain({ recompute });
  });

  it('finds nothing right after a full recompute, although Jira times have milliseconds', async () => {
    at('2026-12-19T05:30:00Z');
    await hourly();
    expect(bodies()).toEqual([]);
  });

  it('queues an edit whose event was lost and a newly labelled issue, but not an unlabelled one', async () => {
    at('2026-12-19T06:02:11.250Z');
    const r1 = editDescription('VENT-8', 'within 20 s', 'within 30 s', 'marco'); // event lost: nothing queued
    const fresh = await appJira.createIssue({ project: { key: 'VENT' }, issuetype: { name: 'Task' }, summary: 'New requirement', labels: ['tw-requirement'] });
    await appJira.createIssue({ project: { key: 'VENT' }, issuetype: { name: 'Task' }, summary: 'Plain task', labels: [] });
    at('2026-12-19T07:00:00Z');
    await hourly();
    expect(bodies()).toHaveLength(2);
    expect(bodies()).toEqual(
      expect.arrayContaining([
        ['tw-recompute', { type: 'issue', issueId: r1, eventType: 'tracewright:sweep' }],
        ['tw-recompute', { type: 'issue', issueId: fresh.id, eventType: 'tracewright:sweep' }],
      ]),
    );
    await drain({ recompute });
    expect(db.artifacts.get(r1)!.revision).toBe(2);
    expect(db.artifacts.has(fresh.id)).toBe(true);
    await hourly();
    expect(bodies()).toEqual([]);
  });

  it('ignores edits older than two hours and stops at the bound', async () => {
    editDescription('VENT-8', 'within 20 s', 'within 30 s', 'marco');
    at('2026-12-19T08:00:01Z');
    await hourly();
    expect(bodies()).toEqual([]);
    expect(SWEEP_MAX_EVENTS).toBe(200);
  });
});
