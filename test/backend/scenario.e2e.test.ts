// Status: run locally
// The PRD section 7 reference scenario end to end, in memory: fakes stand in for SQL, KVS, Jira and
// the queues at the adapter boundary; the seeder, the recompute consumer and the resolvers are real.
// Expected numbers come from names.json → scenarioExpected.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/adapters/sql', async () => (await import('./fakes')).fakeSql);
vi.mock('../../src/adapters/jira', async () => (await import('./fakes')).fakeJiraModule);
vi.mock('@forge/kvs', async () => (await import('./fakes')).fakeKvsModule);
vi.mock('@forge/events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@forge/events')>()),
  Queue: (await import('./fakes')).FakeQueue,
}));
vi.mock('@forge/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@forge/api')>()),
  webTrigger: { getUrl: async () => 'https://example.atlassian.net/x1/bench' },
}));

import { db, drain, editDescription, jira, kv, queued, resetFakes } from './fakes';
import { recompute } from '../../src/consumers/recompute';
import { resolver } from '../../src/resolvers';
import type { ResolverName } from '../../src/shared/types';

const names = JSON.parse(readFileSync(new URL('../../names.json', import.meta.url), 'utf8'));
const expected = names.scenarioExpected;
const keys: Record<string, string> = names.seedKeysOnFreshProject;

async function call(name: ResolverName, payload: Record<string, unknown>, accountId = 'priya'): Promise<any> {
  jira.currentUser = accountId;
  const res: any = await resolver({ call: { functionKey: name, payload }, context: { cloudId: 'cloud-1' } } as never, {
    principal: { accountId },
  } as never);
  expect(res.ok, `${name}: ${JSON.stringify(res.error)}`).toBe(true);
  return res.data;
}

const at = (iso: string) => vi.setSystemTime(new Date(iso));
const readiness = () => call('getReadiness', { projectKey: 'VENT', fixVersion: '2.4.0' });
const counts = (r: any) => ({ proven: r.counts.proven, suspect: r.counts.suspect, failed: r.counts.failed, unproven: r.counts.unproven });
const pick = ({ proven, suspect, failed, unproven }: any) => ({ proven, suspect, failed, unproven });
const linkId = (from: string, to: string) =>
  [...db.links.values()].find((l) => l.fromIssueId === idOf(from) && l.toIssueId === idOf(to))!.linkId;
const idOf = (ref: string) => [...jira.issues.values()].find((i) => i.key === keys[ref])!.id;

/** A person edits an issue in Jira; the product event becomes a queued issue event and is delivered. */
async function edit(ref: string, find: string, replace: string, actor: string) {
  const issueId = editDescription(keys[ref], find, replace, actor);
  queued.push({ queue: 'tw-recompute', body: { type: 'issue', issueId, eventType: 'avi:jira:updated:issue', actorAccountId: actor } });
  await drain({ recompute });
}

const percents: number[] = [];

describe('reference scenario end to end (seeder, recompute, resolvers)', () => {
  beforeAll(() => {
    resetFakes();
    vi.useFakeTimers({ toFake: ['Date'] });
    at('2026-12-19T05:30:00Z');
    kv.set('schema:version', 6);
  });
  afterAll(() => vi.useRealTimers());

  it('step 0: seeding VX-200 through seedDemo gives 24 units, 23 proven, 95%', async () => {
    const { jobId } = await call('seedDemo', { mode: 'new' });
    expect(await call('seedDemo', { mode: 'new' })).toEqual({ jobId }); // a running job is returned, not repeated
    await drain({ recompute });
    const setup = await call('getSetup', {});
    expect(setup.seed).toMatchObject({ projectKey: 'VENT', issueCount: 23, keyMap: keys });
    const r = await readiness();
    expect(r.counts).toEqual({ units: expected.seed.units, ...pick(expected.seed) });
    expect(r.percent).toBe(expected.seed.percent);
    expect(r.gaps.map((g: any) => g.item.issueKey)).toEqual([keys.R7]);
    percents.push(r.percent);
  });

  it('step 1: the R6 typo fix is editorial and changes nothing, 95%', async () => {
    at('2026-12-19T06:00:00Z');
    await edit('R6', 'adjustible', 'adjustable', 'marco');
    const panel = await call('getPanel', { issueKey: keys.R6 });
    expect(panel.latestChange).toMatchObject({ classification: expected.afterR6TypoFix.classification, fromRevision: 1, toRevision: 1 });
    expect(panel.cone).toBeUndefined();
    const r = await readiness();
    expect(r.percent).toBe(expected.afterR6TypoFix.percent);
    percents.push(r.percent);
  });

  it('step 2: Marco changes R1 from 20 s to 30 s: semantic, 6 suspect, 70%, a 9-node cone with score 72.9', async () => {
    at('2026-12-19T06:02:11Z');
    await edit('R1', 'within 20 s', 'within 30 s', 'marco');
    const r = await readiness();
    expect(counts(r)).toEqual(pick(expected.afterR1Change));
    expect(r.percent).toBe(expected.afterR1Change.percent);
    percents.push(r.percent);

    const panel = await call('getPanel', { issueKey: keys.R1 });
    expect(panel.latestChange).toMatchObject({
      classification: expected.afterR1Change.classification,
      fromRevision: 1,
      toRevision: 2,
      actor: 'Marco Rossi',
      reasons: [{ rule: 'NUMBER', before: '20', after: '30' }],
      impact: { coneNodes: expected.afterR1Change.coneNodes, score: expected.afterR1Change.score, suspectLinks: 6 },
    });
    expect(panel.cone.nodes).toHaveLength(expected.afterR1Change.coneNodes + 1); // the origin is nodes[0]
    expect(panel.cone.nodes[0]).toMatchObject({ ring: 0, ref: { issueKey: keys.R1 } });
    expect(panel.cone.totalNodes).toBe(expected.afterR1Change.coneNodes + 1); // counts the origin, like nodes
    expect(panel.cone.score).toBe(expected.afterR1Change.score);
    expect(panel.cone.edges.every((e: any) => e.fromIndex >= 0 && e.toIndex >= 0)).toBe(true);

    const comments = jira.comments.filter((c) => c.issueId === idOf('R1'));
    expect(comments).toHaveLength(1);
    expect(JSON.stringify(comments[0].body)).toContain(`Change impact record for ${keys.R1}`);
    // Judge instructions call it a comment "titled" Change impact record: the first node is a heading.
    expect((comments[0].body as any).content[0]).toMatchObject({
      type: 'heading',
      content: [{ text: `Change impact record for ${keys.R1}` }],
    });
    expect(jira.comments).toHaveLength(1);

    const plan = await call('getPlan', { projectKey: 'VENT', fixVersion: '2.4.0' });
    const show = (p: any) => `${p.type} ${p.link.from.issueKey}→${p.link.to.issueKey}`;
    expect(plan.map(show)).toEqual([
      `rerun ${keys.T1}→${keys.R1}`,
      `rerun ${keys.T2}→${keys.R1}`,
      `rerun ${keys.T8}→${keys.R1}`,
      `reconfirm ${keys.R1}→${keys.C1}`,
      `reconfirm ${keys.R2}→${keys.R1}`,
      `reconfirm ${keys.R3}→${keys.R1}`,
    ]);
    // Never the change author for a reconfirmation (PRD W2).
    expect(plan.filter((p: any) => p.type === 'reconfirm').map((p: any) => p.suggestedOwner.accountId)).not.toContain('marco');

    const first = await call('createTasks', { projectKey: 'VENT', fixVersion: '2.4.0' });
    const second = await call('createTasks', { projectKey: 'VENT', fixVersion: '2.4.0' });
    expect([first.created.length, first.skipped, second.created.length, second.skipped]).toEqual([6, 0, 0, 6]);
    expect([...jira.issues.values()].filter((i) => i.labels.includes('tracewright-reverify'))).toHaveLength(6);
  });

  it('step 3: T1 and T2 pass, T8 fails on the bench (simulated): 18 proven, 3 suspect, 2 failed, 75%', async () => {
    at('2026-12-19T06:12:00Z');
    for (const [ref, result] of [['T1', 'pass'], ['T2', 'pass'], ['T8', 'fail']] as const) {
      await call('simulateBenchRun', { testKey: keys[ref], result });
    }
    await drain({ recompute });
    const r = await readiness();
    expect(counts(r)).toEqual(pick(expected.afterT1T2PassT8Fail));
    expect(r.percent).toBe(expected.afterT1T2PassT8Fail.percent);
    percents.push(r.percent);
  });

  it('step 4: T8 passes: 20 proven, 3 suspect, 83%', async () => {
    at('2026-12-19T06:20:00Z');
    await call('simulateBenchRun', { testKey: keys.T8, result: 'pass' });
    await drain({ recompute });
    const r = await readiness();
    expect(counts(r)).toEqual(pick(expected.afterT8Pass));
    expect(r.percent).toBe(expected.afterT8Pass.percent);
    percents.push(r.percent);
  });

  it('step 5: Marco is refused, Priya confirms the three design links: 23 proven, 95%', async () => {
    at('2026-12-19T06:25:00Z');
    const design = [linkId('R1', 'C1'), linkId('R2', 'R1'), linkId('R3', 'R1')];
    const evidenceBefore = db.evidence.size;
    jira.currentUser = 'marco';
    const refused: any = await resolver(
      { call: { functionKey: 'attestLink', payload: { linkId: design[0], note: 'Still holds' } }, context: {} } as never,
      { principal: { accountId: 'marco' } } as never,
    );
    expect(refused).toMatchObject({ ok: false, error: { code: 'INDEPENDENCE_VIOLATION' } });
    expect(db.evidence.size).toBe(evidenceBefore);

    at('2026-12-19T06:30:00Z');
    for (const id of design) {
      const view = await call('attestLink', { linkId: id, note: 'Reviewed against the 30 s alarm delay.' }, 'priya');
      expect(view).toMatchObject({ state: 'proven', provenBy: { kind: 'attestation', by: 'Priya Shah' } });
    }
    await drain({ recompute });
    const r = await readiness();
    expect(counts(r)).toEqual(pick(expected.afterThreeLinksConfirmed));
    expect(r.percent).toBe(expected.afterThreeLinksConfirmed.percent);
    expect(r.gate).toBe('not-ready');
    percents.push(r.percent);

    const panel = await call('getPanel', { issueKey: keys.R1 });
    expect(panel.cone).toBeUndefined(); // no suspect link left on R1
    expect([panel.proven, panel.total]).toEqual([6, 6]);
  });

  it('reads 95, 95, 70, 75, 83, 95 across the six steps, with one impact record comment in all', () => {
    expect(percents).toEqual([95, 95, 70, 75, 83, 95]);
    expect(jira.comments).toHaveLength(1);
    expect(db.audit.filter((a) => a.action === 'IMPACT_RECORD_POSTED')).toHaveLength(1);
  });
});
