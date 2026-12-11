// Status: run locally
// The seven Rovo actions over the in-memory adapters, and the rule that they never reach Teamwork Graph.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/adapters/sql', async () => (await import('./fakes')).fakeSql);
vi.mock('../../src/adapters/jira', async () => (await import('./fakes')).fakeJiraModule);
vi.mock('@forge/kvs', async () => (await import('./fakes')).fakeKvsModule);
vi.mock('@forge/events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@forge/events')>()),
  Queue: (await import('./fakes')).FakeQueue,
}));

import { db, drain, editDescription, jira, kv, queued, resetFakes } from './fakes';
import * as actions from '../../src/actions';
import { recompute } from '../../src/consumers/recompute';
import { requestSeed } from '../../src/seed/seeder';
import { recordRuns } from '../../src/webtrigger/benchIngest';

type Act = (payload?: Record<string, unknown>, context?: any) => Promise<any>;
const ACTIONS: [string, Act, Record<string, unknown>][] = [
  ['get-impact-cone', actions.actGetImpactCone, { issueKey: 'VENT-8' }],
  ['list-open-proof', actions.actListOpenProof, { projectKey: 'VENT', fixVersion: '2.4.0' }],
  ['get-release-readiness', actions.actGetReleaseReadiness, { projectKey: 'VENT', fixVersion: '2.4.0' }],
  ['explain-trace', actions.actExplainTrace, { issueKey: 'VENT-8' }],
  ['plan-reverification', actions.actPlanReverification, { projectKey: 'VENT', fixVersion: '2.4.0' }],
  ['create-reverification-tasks', actions.actCreateReverifyTasks, { projectKey: 'VENT', fixVersion: '2.4.0' }],
  ['check-proposed-edit', actions.actCheckProposedEdit, { issueKey: 'VENT-9', proposedSummary: 'REQ: Apnoea alarm indication and log' }],
];
const asUser = (accountId: string) => ({ principal: { accountId } });

async function seedAndChangeR1() {
  await requestSeed({ mode: 'new', accountId: 'priya' });
  await drain({ recompute });
  vi.setSystemTime(new Date('2026-12-19T06:02:11Z'));
  const issueId = editDescription('VENT-8', 'within 20 s', 'within 30 s', 'marco');
  queued.push({ queue: 'tw-recompute', body: { type: 'issue', issueId, eventType: 'avi:jira:updated:issue', actorAccountId: 'marco' } });
  await drain({ recompute });
  vi.setSystemTime(new Date('2026-12-19T06:02:31Z'));
}

beforeEach(() => {
  resetFakes();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-19T05:00:00Z'));
  kv.set('schema:version', 6);
});
afterEach(() => vi.useRealTimers());

describe('every action', () => {
  it('answers a summary, computedAt and hiddenCount, and never throws', async () => {
    await seedAndChangeR1();
    for (const [name, act, input] of ACTIONS) {
      const ok = await act(input, asUser('priya'));
      expect(Object.keys(ok).slice(0, 1), name).toEqual(['summary']);
      expect(ok, name).toMatchObject({ summary: expect.any(String), computedAt: '2026-12-19T06:02:31Z', hiddenCount: 0 });
      expect(ok.error, name).toBeUndefined();
    }
    db.failWith = new Error('Forge SQL did not answer within 5 seconds');
    for (const [name, act, input] of ACTIONS) {
      const failed = await act(input, asUser('priya'));
      expect(failed, name).toMatchObject({ error: 'INTERNAL', hiddenCount: 0, summary: expect.stringContaining('could not answer') });
    }
    db.failWith = undefined;
    kv.delete('schema:version');
    for (const [name, act, input] of ACTIONS) expect((await act(input)).error, name).toBe('SETUP_PENDING');
  });

  it('never imports the Teamwork Graph adapter, directly or through another module', () => {
    const seen = new Set<string>();
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const source = readFileSync(file, 'utf8');
      for (const [, spec] of source.matchAll(/from '(\.[^']+)'/g)) {
        if (spec.endsWith('.json')) continue; // data (the engine's word list) imports nothing
        const target = new URL(spec.endsWith('.ts') ? spec : `${spec}.ts`, `file://${file}`);
        let path = target.pathname;
        try {
          readFileSync(path);
        } catch {
          path = new URL(`${spec}/index.ts`, `file://${file}`).pathname;
        }
        visit(path);
      }
    };
    visit(new URL('../../src/actions/index.ts', import.meta.url).pathname);
    expect(seen.size).toBeGreaterThan(10); // the walk did follow imports
    expect([...seen].some((f) => f.endsWith('/src/lib/release.ts'))).toBe(true);
    expect([...seen].filter((f) => f.endsWith('/adapters/twg.ts'))).toEqual([]);
  });
});

describe('summaries', () => {
  it('reads release readiness in the words of API spec 3 at scenario step 2', async () => {
    await seedAndChangeR1();
    const res: any = await actions.actGetReleaseReadiness({ projectKey: 'VENT', fixVersion: '2.4.0' }, asUser('priya'));
    expect(res.summary).toBe('Release 2.4.0 of VENT is 70% proven and not ready: 6 suspect links and 1 coverage gap.');
    expect(res.readiness).toMatchObject({ percent: 70, counts: { units: 24, proven: 17, suspect: 6, failed: 0, unproven: 1 } });
    const blocker = res.readiness.blockers.find((b: any) => b.from.issueKey === 'VENT-15');
    expect(blocker).toMatchObject({
      state: 'suspect',
      suspectSince: { at: '2026-12-19T06:02:11Z', issueKey: 'VENT-8', revision: 2 },
      to: { issueKey: 'VENT-8', revision: 2 },
    });
  });

  it('names the change, the cone and the plan', async () => {
    await seedAndChangeR1();
    const cone = await actions.actGetImpactCone({ issueKey: 'VENT-8' }, asUser('priya'));
    expect(cone.summary).toBe(
      'VENT-8 changed from revision 1 to 2 on 2026-12-19 06:02 UTC, high risk (NUMBER "20" to "30"). ' +
        'The impact cone holds 9 items beyond VENT-8 with score 72.9; 6 links became suspect and 6 are still suspect.',
    );
    const open = await actions.actListOpenProof({ projectKey: 'VENT', fixVersion: '2.4.0' }, asUser('priya'));
    expect(open.summary).toBe('Release 2.4.0 of VENT has 7 open items: 6 suspect links and 1 coverage gap.');
    const plan = await actions.actPlanReverification({ projectKey: 'VENT', issueKey: 'VENT-8' }, asUser('priya'));
    expect(plan.summary).toBe('The re-verification plan for project VENT has 6 items: 3 test reruns and 3 link reconfirmations.');
    const trace: any = await actions.actExplainTrace({ issueKey: 'VENT-8' }, asUser('priya'));
    expect(trace.summary).toMatch(/^VENT-8 is a requirement at revision 2\. It depends on \d+ items? and \d+ items? depend on it/);
    expect(trace.links.length).toBeGreaterThan(0);
  });

  it('reads the issue from the Rovo context when the input is missing, and redacts for the caller', async () => {
    await seedAndChangeR1();
    jira.hidden.set('marco', new Set(['VENT-15']));
    jira.currentUser = 'marco';
    const res = await actions.actGetReleaseReadiness({ context: { jira: { projectKey: 'VENT' } }, fixVersion: '2.4.0' }, asUser('marco'));
    expect(res.hiddenCount).toBe(1);
    expect(JSON.stringify(res.readiness)).not.toContain('VENT-15');
    const cone: any = await actions.actGetImpactCone({ context: { jira: { issueKey: 'VENT-8' } } }, asUser('marco'));
    expect(cone.cone.hiddenCount).toBe(1);
  });

  it('create-reverification-tasks shares the createTasks code: 6 tasks, then 6 skipped', async () => {
    await seedAndChangeR1();
    const first = await actions.actCreateReverifyTasks({ projectKey: 'VENT', fixVersion: '2.4.0' }, asUser('priya'));
    expect(first.created).toHaveLength(6);
    expect(first.summary).toMatch(/^Created 6 re-verification tasks in VENT: VENT-24, VENT-25, VENT-26, VENT-27, VENT-28, VENT-29\.$/);
    const again = await actions.actCreateReverifyTasks({ projectKey: 'VENT', fixVersion: '2.4.0' }, asUser('priya'));
    expect(again).toMatchObject({ created: [], skipped: 6, summary: 'Created no new tasks in VENT. 6 plan items already had a task.' });
    expect(db.audit.filter((a) => a.action === 'TASKS_CREATED').map((a) => [a.actor, a.detail.count])).toEqual([['priya', 6]]);
  });
});

describe('check-proposed-edit', () => {
  async function seeded() {
    await requestSeed({ mode: 'new', accountId: 'priya' });
    await drain({ recompute });
  }
  const vent8 = () => [...db.artifacts.values()].find((a) => a.issueKey === 'VENT-8')!;

  it('names the links a semantic edit would leave unproven, and saves nothing', async () => {
    await seeded();
    const before = { revision: vent8().revision, text: vent8().contentText, changes: db.changes.size };
    const proposed = before.text.split('\n')[1].replace('within 20 s', 'within 30 s');
    const res: any = await actions.actCheckProposedEdit({ issueKey: 'VENT-8', proposedDescription: proposed }, asUser('priya'));
    expect(res.classification).toBe('semantic');
    expect(res.reasons).toEqual([{ rule: 'NUMBER', before: '20', after: '30' }]);
    expect(res.revisionAfter).toBe(before.revision + 1);
    expect(res.wouldBecomeSuspect).toHaveLength(6);
    expect(res.summary).toMatch(/^The proposed edit to VENT-8 is a semantic change, high risk \(NUMBER "20" to "30"\)\. Saving it would raise VENT-8 to revision 2 and make 6 proven links suspect \(/);
    expect(res.summary).toContain('VENT-15 verifies VENT-8');
    expect(res.summary).toMatch(/Nothing was saved\.$/);
    expect({ revision: vent8().revision, text: vent8().contentText, changes: db.changes.size }).toEqual(before);
  });

  it('calls a spelling fix editorial with no lost proof, and refuses an empty proposal', async () => {
    await seeded();
    const proposed = vent8().contentText.split('\n')[1].replace('alarm', 'alram');
    const typo: any = await actions.actCheckProposedEdit({ issueKey: 'VENT-8', proposedDescription: proposed }, asUser('priya'));
    expect(typo).toMatchObject({ classification: 'editorial', wouldBecomeSuspect: [] });
    expect(typo.summary).toMatch(/^The proposed edit to VENT-8 is editorial .*keeps revision 1 and no link loses its proof\. Nothing was saved\.$/);
    const empty = await actions.actCheckProposedEdit({ issueKey: 'VENT-8' }, asUser('priya'));
    expect(empty).toMatchObject({ error: 'VALIDATION', summary: 'Give the proposed summary or description.' });
  });

  it('redacts links to items the caller cannot see', async () => {
    await seeded();
    jira.hidden.set('marco', new Set(['VENT-15']));
    jira.currentUser = 'marco';
    const proposed = vent8().contentText.split('\n')[1].replace('within 20 s', 'within 30 s');
    const res: any = await actions.actCheckProposedEdit({ issueKey: 'VENT-8', proposedDescription: proposed }, asUser('marco'));
    expect(res.hiddenCount).toBeGreaterThan(0);
    expect(JSON.stringify(res)).not.toContain('VENT-15');
    expect(res.wouldBecomeSuspect).toHaveLength(6);
  });
});

describe('readiness while runs are processed', () => {
  it('counts runs recompute has not stamped yet, and drops the count once they are', async () => {
    await requestSeed({ mode: 'new', accountId: 'priya' });
    await drain({ recompute });
    const done: any = await actions.actGetReleaseReadiness({ projectKey: 'VENT' }, asUser('priya'));
    expect(done.readiness.processingRuns).toBeUndefined();
    const t1 = [...db.artifacts.values()].find((a) => a.issueKey === 'VENT-15')!;
    await recordRuns([
      {
        projectId: t1.projectId,
        testIssueId: t1.issueId,
        testKey: 'VENT-15',
        result: 'pass',
        source: 'bench',
        externalRunId: 'late-1',
        reportUrl: null,
        summary: 'A run that waits in the queue.',
        runAt: '2026-12-19T05:00:00Z',
        actorAccountId: null,
      },
    ]);
    const waiting: any = await actions.actGetReleaseReadiness({ projectKey: 'VENT' }, asUser('priya'));
    expect(waiting.readiness.processingRuns).toBe(1);
    await drain({ recompute });
    const after: any = await actions.actGetReleaseReadiness({ projectKey: 'VENT' }, asUser('priya'));
    expect(after.readiness.processingRuns).toBeUndefined();
  });
});
