// Status: generated, not run
// The VX-200 seed module and the seeder, run through the real recompute consumer.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/adapters/sql', async () => (await import('./fakes')).fakeSql);
vi.mock('../../src/adapters/jira', async () => (await import('./fakes')).fakeJiraModule);
vi.mock('@forge/kvs', async () => (await import('./fakes')).fakeKvsModule);
vi.mock('@forge/events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@forge/events')>()),
  Queue: (await import('./fakes')).FakeQueue,
}));

import { addProject, db, drain, issueByKey, jira, kv, queued, resetFakes } from './fakes';
import { recompute } from '../../src/consumers/recompute';
import { requestSeed, SEED_PROJECT } from '../../src/seed/seeder';
import { VX200 } from '../../src/seed/vx200';
import { AppError } from '../../src/lib/envelope';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/vx200.json', import.meta.url), 'utf8'));
const names = JSON.parse(readFileSync(new URL('../../names.json', import.meta.url), 'utf8'));

async function seedNew() {
  const { jobId } = await requestSeed({ mode: 'new', accountId: 'priya' });
  await drain({ recompute });
  return jobId;
}

const status = () => kv.get('seed:status') as any;
const linkOf = (fromKey: string, toKey: string) =>
  [...db.links.values()].find((l) => l.fromIssueId === issueByKey(fromKey)!.id && l.toIssueId === issueByKey(toKey)!.id);

beforeEach(() => {
  resetFakes();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-19T05:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('seed data', () => {
  it('is the fixture, unchanged', () => {
    expect(VX200).toEqual(fixture);
  });
});

describe('seeder', () => {
  it('creates VENT with 23 issues in file order, 23 links and version 2.4.0, then proves 23 of 24 units', async () => {
    await seedNew();
    const project = jira.projects.get('VENT')!;
    expect(project.name).toBe(SEED_PROJECT.name);
    expect(project.lead?.accountId).toBe('priya');
    expect(project.versions.map((v) => v.name)).toEqual(['2.4.0']);
    expect(status().keyMap).toEqual(names.seedKeysOnFreshProject);
    expect(status().job).toEqual({ state: 'done', done: 23, total: 23 });
    expect(status()).toMatchObject({ projectKey: 'VENT', projectId: project.id, issueCount: 23 });

    expect(jira.links.size).toBe(23);
    expect(db.artifacts.size).toBe(23);
    expect(db.links.size).toBe(23);
    expect([...db.links.values()].every((l) => l.state === 'proven')).toBe(true);
    expect([...db.evidence.values()].filter((e) => e.kind === 'run' && e.source === 'seed')).toHaveLength(9);
    expect(db.audit.filter((a) => a.action === 'SEED_LOADED')).toHaveLength(1);
  });

  it('keeps the R6 typo and writes kind and severity labels', async () => {
    await seedNew();
    expect(JSON.stringify(issueByKey('VENT-13')!.description)).toContain('adjustible');
    expect(issueByKey('VENT-1')!.labels).toEqual(['tw-hazard', 'tw-sev-3']);
    expect(issueByKey('VENT-8')!.fixVersions).toEqual([{ name: '2.4.0' }]);
    expect(issueByKey('VENT-8')!.issuetype.name).toBe('Task');
  });

  it('makes each dependent the Jira source of its link, so R2 derives R1 reads from R2 to R1', async () => {
    await seedNew();
    const r2r1 = [...jira.links.values()].find((l) => [l.sourceId, l.destinationId].sort().join() === [issueByKey('VENT-9')!.id, issueByKey('VENT-8')!.id].sort().join())!;
    expect([r2r1.sourceId, r2r1.destinationId]).toEqual([issueByKey('VENT-9')!.id, issueByKey('VENT-8')!.id]);
    expect(linkOf('VENT-9', 'VENT-8')?.linkType).toBe('derives');
    expect(status().linkSwap).toBe(false);
  });

  it('stores R2 derives R1 from R2 to R1 even when the site stores link ends the other way round', async () => {
    jira.reverseLinks = true;
    await seedNew();
    expect(status().linkSwap).toBe(true);
    expect(linkOf('VENT-9', 'VENT-8')?.linkType).toBe('derives');
    expect(linkOf('VENT-10', 'VENT-8')?.linkType).toBe('derives');
    expect(jira.links.size).toBe(23);
    expect([...jira.links.values()].every((l) => db.links.get(l.id)?.fromIssueId === l.sourceId || db.links.get(l.id)?.linkType !== 'derives')).toBe(true);
  });

  it('returns the running job to a second request and refuses a new VENT once one exists', async () => {
    const first = await requestSeed({ mode: 'new', accountId: 'priya' });
    expect(await requestSeed({ mode: 'new', accountId: 'priya' })).toEqual(first);
    expect(queued.filter((q) => q.body.type === 'seed')).toHaveLength(1);
    await drain({ recompute });
    await expect(requestSeed({ mode: 'new', accountId: 'priya' })).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('refuses with LINKING_DISABLED when the site has no link types', async () => {
    jira.linkTypes = [];
    const error = await requestSeed({ mode: 'new', accountId: 'priya' }).catch((e) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error.code).toBe('LINKING_DISABLED');
  });

  it('seeds into an existing project with its own keys', async () => {
    const existing = addProject('QA', 'Quality');
    existing.next = 40;
    await requestSeed({ mode: 'existing', projectKey: 'QA', accountId: 'priya' });
    await drain({ recompute });
    expect(status().keyMap.H1).toBe('QA-40');
    expect(status().projectKey).toBe('QA');
    expect(db.links.size).toBe(23);
  });

  it('resumes after an interruption without creating issues twice', async () => {
    await requestSeed({ mode: 'new', accountId: 'priya' });
    const seed = queued.shift()!;
    let created = 0;
    const realCreate = jira.nextIssueId;
    jira.failWith = undefined;
    // Stop after 5 issues: the sixth createIssue call fails with a rate limit.
    const { JiraRateLimitError } = await import('../../src/adapters/jira');
    const original = jira.calls.push.bind(jira.calls);
    jira.calls.push = (...items: string[]) => {
      if (items[0] === 'app:createIssue' && ++created === 6) jira.failWith = new JiraRateLimitError(10);
      return original(...items);
    };
    const result = await recompute({ body: seed.body });
    expect(JSON.parse(JSON.stringify(result))).toMatchObject({ _retry: true });
    expect(jira.nextIssueId - realCreate).toBe(5);
    jira.calls.push = original;
    jira.failWith = undefined;
    await recompute({ body: seed.body });
    await drain({ recompute });
    expect(jira.issues.size).toBe(23);
    expect(status().job.state).toBe('done');
  });
});
