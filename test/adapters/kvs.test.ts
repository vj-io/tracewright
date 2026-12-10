// Status: generated, not run
import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, unknown>();
vi.mock('@forge/kvs', () => {
  const kvs = {
    get: vi.fn(async (key: string) => store.get(key)),
    set: vi.fn(async (key: string, value: unknown) => void store.set(key, value)),
    delete: vi.fn(async (key: string) => void store.delete(key)),
  };
  return { kvs, default: kvs };
});

import * as kv from '../../src/adapters/kvs';

beforeEach(() => store.clear());

describe('KVS adapter', () => {
  it('returns the data-model defaults when no settings are stored', async () => {
    const s = await kv.getSettings();
    expect(s.kindLabels).toEqual({
      requirement: 'tw-requirement',
      hazard: 'tw-hazard',
      control: 'tw-control',
      test: 'tw-test',
    });
    expect(s.severityLabels).toEqual({ '1': 'tw-sev-1', '2': 'tw-sev-2', '3': 'tw-sev-3' });
    expect(s.kindIssueTypes.test).toEqual(['Test Case', 'Test']);
    expect(s.independenceRule).toBe(true);
    expect(s.postImpactRecord).toBe(true);
    expect(s.graphPublishProjects).toEqual([]);
    expect(s.protectedTerms).toEqual({});
  });

  it('fills missing parts of stored settings from the defaults', async () => {
    store.set('settings', { independenceRule: false, kindLabels: { test: 'qa-test' } });
    const s = await kv.getSettings();
    expect(s.independenceRule).toBe(false);
    expect(s.kindLabels.test).toBe('qa-test');
    expect(s.kindLabels.hazard).toBe('tw-hazard');
  });

  it('stores the schema version as a number', async () => {
    expect(await kv.getSchemaVersion()).toBeNull();
    await kv.setSchemaVersion(6);
    expect(store.get('schema:version')).toBe(6);
    expect(await kv.getSchemaVersion()).toBe(6);
  });

  it('sets and clears pending markers per issue', async () => {
    await kv.setPending('10008', '2026-12-19T06:02:11Z');
    expect(store.get('pending:10008')).toBe('2026-12-19T06:02:11Z');
    expect(await kv.getPending('10008')).toBe('2026-12-19T06:02:11Z');
    await kv.clearPending('10008');
    expect(await kv.getPending('10008')).toBeUndefined();
  });

  it('reads team context as stale after 15 minutes', async () => {
    const ctx = { status: 'ok' as const, teams: [], members: [], fetchedAt: '2026-12-19T06:00:00Z' };
    await kv.setTeamCache('10000', ctx);
    expect(store.has('twg:teams:10000')).toBe(true);
    expect((await kv.getTeamCache('10000', new Date('2026-12-19T06:14:59Z')))?.stale).toBe(false);
    expect((await kv.getTeamCache('10000', new Date('2026-12-19T06:15:01Z')))?.stale).toBe(true);
    expect(await kv.getTeamCache('99999', new Date())).toBeUndefined();
  });

  it('keeps the bench token only as a hash, the seed status and the graph connection', async () => {
    await kv.setBenchTokenHash('ab'.repeat(32));
    expect(await kv.getBenchTokenHash()).toBe('ab'.repeat(32));
    await kv.setGraphConnection({ connectionId: 'c-1', connectedAt: '2026-12-19T06:00:00Z' });
    expect(await kv.getGraphConnection()).toEqual({ connectionId: 'c-1', connectedAt: '2026-12-19T06:00:00Z' });
    await kv.deleteGraphConnection();
    expect(await kv.getGraphConnection()).toBeUndefined();
    const seed: kv.SeedStatus = {
      projectId: '10000',
      projectKey: 'VENT',
      createdAt: '2026-12-19T06:00:00Z',
      issueCount: 23,
      keyMap: { R1: 'VENT-8' },
      job: { state: 'done', done: 23, total: 23 },
    };
    await kv.setSeedStatus(seed);
    expect(await kv.getSeedStatus()).toEqual(seed);
  });
});
