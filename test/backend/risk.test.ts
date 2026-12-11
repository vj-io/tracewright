// Status: run locally
// The risk rank end to end over the in-memory adapters: recompute stores the rule hits, then the panel,
// the Changes list, readiness, the plan, the impact record and the Rovo actions read the rank back.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/adapters/sql', async () => (await import('./fakes')).fakeSql);
vi.mock('../../src/adapters/jira', async () => (await import('./fakes')).fakeJiraModule);
vi.mock('@forge/kvs', async () => (await import('./fakes')).fakeKvsModule);
vi.mock('@forge/events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@forge/events')>()),
  Queue: (await import('./fakes')).FakeQueue,
}));
vi.mock('@forge/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@forge/api')>()),
  default: { asUser: () => ({ requestTeamworkGraph: vi.fn() }), asApp: () => ({}) },
  webTrigger: { getUrl: async () => 'https://example.atlassian.net/x1/bench' },
}));

import { drain, editDescription, issueByKey, jira, kv, queued, resetFakes } from './fakes';
import * as actions from '../../src/actions';
import { recompute } from '../../src/consumers/recompute';
import { resolver } from '../../src/resolvers';
import { requestSeed } from '../../src/seed/seeder';
import type { ResolverName } from '../../src/shared/types';

async function call(name: ResolverName, payload: Record<string, unknown>): Promise<any> {
  jira.currentUser = 'priya';
  const res: any = await resolver({ call: { functionKey: name, payload }, context: { cloudId: 'cloud-1' } } as never, { principal: { accountId: 'priya' } } as never);
  expect(res.ok, JSON.stringify(res)).toBe(true);
  return res.data;
}

async function edit(key: string, find: string, replace: string, at: string) {
  vi.setSystemTime(new Date(at));
  const issueId = editDescription(key, find, replace, 'marco');
  queued.push({ queue: 'tw-recompute', body: { type: 'issue', issueId, eventType: 'avi:jira:updated:issue', actorAccountId: 'marco' } });
  await drain({ recompute });
}

/** The VX-200 seed, then VENT-8's number change (high risk) and a rewording of VENT-12 (low risk). */
async function numberThenRewording() {
  await requestSeed({ mode: 'new', accountId: 'priya' });
  await drain({ recompute });
  await edit('VENT-8', 'within 20 s', 'within 30 s', '2026-12-19T06:02:11Z');
  await edit('VENT-12', 'pressure relief valve', 'pressure safety valve', '2026-12-19T06:05:00Z');
  vi.setSystemTime(new Date('2026-12-19T06:10:00Z'));
}

beforeEach(() => {
  resetFakes();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-19T05:00:00Z'));
  kv.set('schema:version', 6);
});
afterEach(() => vi.useRealTimers());

describe('risk from stored changes', () => {
  it('the Changes list and the panel carry the rank next to the classification', async () => {
    await numberThenRewording();
    const list: any[] = await call('listChanges', { projectKey: 'VENT' });
    const byKey = new Map(list.map((c) => [c.issueKey, c]));
    expect(byKey.get('VENT-8')).toMatchObject({ classification: 'semantic', risk: 'high', reasons: [{ rule: 'NUMBER', before: '20', after: '30' }] });
    expect(byKey.get('VENT-12')).toMatchObject({
      classification: 'semantic',
      risk: 'low',
      reasons: [{ rule: 'WORD_CHANGED', before: 'relief', after: 'safety' }],
    });
    expect((await call('getPanel', { issueKey: 'VENT-12' })).latestChange.risk).toBe('low');
  });

  it('readiness splits the suspect links by risk and keeps its percentage', async () => {
    await numberThenRewording();
    const r = await call('getReadiness', { projectKey: 'VENT', fixVersion: '2.4.0' });
    expect(r.counts.suspect).toBe(9);
    expect(r.suspectRisk).toEqual({ high: 6, low: 3 });
    expect(r.percent).toBe(Math.floor((100 * r.counts.proven) / r.counts.units));
  });

  it('the plan puts the words-only change after the number change and says how to close it', async () => {
    await numberThenRewording();
    const items: any[] = await call('getPlan', { projectKey: 'VENT', fixVersion: '2.4.0' });
    expect(items.map((i) => `${i.type} ${i.link.from.issueKey}→${i.link.to.issueKey} ${i.risk}`)).toEqual([
      'rerun VENT-15→VENT-8 high',
      'rerun VENT-16→VENT-8 high',
      'rerun VENT-22→VENT-8 high',
      'reconfirm VENT-8→VENT-4 high',
      'reconfirm VENT-9→VENT-8 high',
      'reconfirm VENT-10→VENT-8 high',
      'rerun VENT-20→VENT-12 low',
      'rerun VENT-23→VENT-12 low',
      'reconfirm VENT-12→VENT-5 low',
    ]);
    expect(items[6].reason).toBe(
      'Words changed only: VENT-12 changed to revision 2. Re-run VENT-20 after updating it, or with the bench naming revision 2.',
    );
    expect(items[0].reason).toBe('VENT-8 changed to revision 2. Update VENT-15 for it and re-run it, or have the bench name revision 2.');
    expect(items[8].reason).toBe('Words changed only: VENT-12 changed to revision 2. A reviewer can confirm the link with a note.');
  });

  it('the posted impact record states the risk', async () => {
    await numberThenRewording();
    const record = (key: string) => JSON.stringify(jira.comments.find((c) => c.issueId === issueByKey(key)!.id)?.body);
    expect(record('VENT-8')).toContain('Risk: high (number 20 → 30)');
    expect(record('VENT-12')).toContain('Risk: low (words changed only; the links still need proof)');
    // The record's plan reads the stored reasons too (lib/ledger engineChange), so its lines say how a rewording closes.
    expect(record('VENT-12')).toContain('Words changed only:');
    expect(record('VENT-8')).not.toContain('Words changed only:');
  });

  it('a protected term set for the project is stored as its own hit and ranks high', async () => {
    kv.set('settings', { protectedTerms: { VENT: ['airway'] } });
    await requestSeed({ mode: 'new', accountId: 'priya' });
    await drain({ recompute });
    await edit('VENT-11', 'Peak airway pressure', 'Peak circuit pressure', '2026-12-19T06:02:11Z');
    const [change] = await call('listChanges', { projectKey: 'VENT' });
    expect(change).toMatchObject({ issueKey: 'VENT-11', risk: 'high', reasons: [{ rule: 'PROTECTED_TERM', before: 'airway', after: 'circuit' }] });
  });

  it('an editorial change escalated by a person ranks high', async () => {
    await requestSeed({ mode: 'new', accountId: 'priya' });
    await drain({ recompute });
    await edit('VENT-13', 'adjustible', 'adjustable', '2026-12-19T06:02:11Z');
    const [typo] = await call('listChanges', { projectKey: 'VENT' });
    expect(typo).toMatchObject({ classification: 'editorial' });
    expect(typo.risk).toBeUndefined();
    const escalated = await call('escalateChange', { changeId: typo.changeId, reason: 'Adjustable is a different requirement here.' });
    expect(escalated).toMatchObject({ classification: 'semantic', risk: 'high' });
  });
});

describe('Rovo actions say the risk', () => {
  it('get-impact-cone names a words-only change', async () => {
    await numberThenRewording();
    const res: any = await actions.actGetImpactCone({ issueKey: 'VENT-12' }, { principal: { accountId: 'priya' } });
    expect(res.change.risk).toBe('low');
    expect(res.summary).toMatch(/^VENT-12 changed from revision 1 to 2 on 2026-12-19 06:05 UTC, words changed only, no number, unit, limit or protected term \(WORD_CHANGED "relief" to "safety"\)\. /);
  });

  it('check-proposed-edit ranks the proposal: a number is high, a rewording low, a typo has no risk', async () => {
    await requestSeed({ mode: 'new', accountId: 'priya' });
    await drain({ recompute });
    const check = (proposedDescription: string): Promise<any> =>
      actions.actCheckProposedEdit({ issueKey: 'VENT-8', proposedDescription }, { principal: { accountId: 'priya' } });
    const text = 'The ventilator shall raise a high-priority apnoea alarm within 20 s of the last detected breath.';
    const number = await check(text.replace('20 s', '45 s'));
    expect(number).toMatchObject({ classification: 'semantic', risk: 'high' });
    expect(number.summary).toMatch(/^The proposed edit to VENT-8 is a semantic change, high risk \(NUMBER "20" to "45"\)\. /);
    const reworded = await check(text.replace('detected', 'sensed'));
    expect(reworded).toMatchObject({ classification: 'semantic', risk: 'low' });
    expect(reworded.summary).toMatch(/^The proposed edit to VENT-8 is a semantic change, words changed only, no number, unit, limit or protected term \(WORD_CHANGED "detected" to "sensed"\)\. /);
    const typo = await check(text.replace('alarm', 'alram'));
    expect(typo.classification).toBe('editorial');
    expect(typo.risk).toBeUndefined();
  });
});
