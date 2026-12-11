// Status: run locally
// Engine spec section 10: re-verification plan, owners, order, idempotent task keys.
import { describe, expect, it } from 'vitest';
import { buildPlan, MAX_TASKS_PER_CALL, selectTasks, type PlanEntry } from '../../src/engine/plan';
import { effectiveSeverity } from '../../src/engine/severity';
import type { Change, LinkState } from '../../src/engine/types';
import { loadSeed, r1Change, refOf, seedEvidence, statesOf, type Seed } from './seed';

function planAfterR1(s: Seed, people: { reviewers: string[]; projectLeadId?: string }, states?: Map<string, LinkState>) {
  const change = r1Change(s);
  return buildPlan({
    links: s.links,
    states: states ?? statesOf(s, seedEvidence(s), [change]),
    artifacts: s.artifacts,
    effSev: effectiveSeverity(s.artifacts, s.links),
    changes: [change],
    ...people,
  });
}

const show = (s: Seed, plan: PlanEntry[]) => {
  const ref = refOf(s);
  return plan.map((p) => `${p.type} ${ref[p.link.from]}→${ref[p.link.to]} ${p.severity}`);
};

describe('buildPlan (spec 10)', () => {
  it('after the R1 change: three reruns (T1, T2, T8 against R1) before three reconfirms, keys ascending', () => {
    const s = loadSeed();
    const plan = planAfterR1(s, { reviewers: ['marco', 'priya'], projectLeadId: 'lead' });
    expect(show(s, plan)).toEqual([
      'rerun T1→R1 3', 'rerun T2→R1 3', 'rerun T8→R1 3',
      'reconfirm R1→C1 3', 'reconfirm R2→R1 3', 'reconfirm R3→R1 3',
    ]);
    expect(plan.map((p) => p.key)).toEqual(['20013:chg-r1', '20014:chg-r1', '20020:chg-r1', '20005:chg-r1', '20011:chg-r1', '20012:chg-r1']);
    expect(plan.every((p) => p.changeId === 'chg-r1')).toBe(true);
    expect(plan.map((p) => p.reason)).toEqual([
      'VENT-8 changed to revision 2. Update VENT-15 for it, have the bench name revision 2, or confirm the link.',
      'VENT-8 changed to revision 2. Update VENT-16 for it, have the bench name revision 2, or confirm the link.',
      'VENT-8 changed to revision 2. Update VENT-22 for it, have the bench name revision 2, or confirm the link.',
      'VENT-8 changed to revision 2.',
      'VENT-8 changed to revision 2.',
      'VENT-8 changed to revision 2.',
    ]);
  });

  it('a rerun goes to the test owner; a reconfirm to the first candidate reviewer who did not make the change', () => {
    const s = loadSeed();
    const plan = planAfterR1(s, { reviewers: ['marco', 'priya'], projectLeadId: 'lead' });
    expect(plan[0].owner).toEqual({ accountId: 'owner-T1', source: 'item-owner' });
    expect(plan[3].owner).toEqual({ accountId: 'priya', source: 'teamwork-graph' });
  });

  it('without an independent reviewer: owner of the depended-on item, else the project lead, else unassigned', () => {
    const s = loadSeed();
    s.artifacts.find((a) => a.id === s.id.R1)!.ownerId = 'marco'; // the author owns R1
    const plan = planAfterR1(s, { reviewers: ['marco'], projectLeadId: 'lead' });
    const reconfirms = plan.filter((p) => p.type === 'reconfirm');
    expect(reconfirms.map((p) => p.owner)).toEqual([
      { accountId: 'owner-C1', source: 'item-owner' }, // R1→C1: C1 is depended on
      { accountId: 'lead', source: 'project-lead' }, // R2→R1: R1's owner made the change
      { accountId: 'lead', source: 'project-lead' },
    ]);
    const leadIsAuthor = planAfterR1(s, { reviewers: [], projectLeadId: 'marco' }).filter((p) => p.type === 'reconfirm');
    expect(leadIsAuthor[1].owner).toBeUndefined();
    expect(leadIsAuthor[1].note).toMatch(/independent/);
  });

  it('a rerun without test owner goes to the project lead, else stays unassigned with a note', () => {
    const s = loadSeed();
    s.artifacts.find((a) => a.id === s.id.T1)!.ownerId = undefined;
    expect(planAfterR1(s, { reviewers: [], projectLeadId: 'lead' })[0].owner).toEqual({ accountId: 'lead', source: 'project-lead' });
    const unowned = planAfterR1(s, { reviewers: [] })[0];
    expect(unowned.owner).toBeUndefined();
    expect(unowned.note).toBeTruthy();
  });

  it('plans failed and unproven verifies links as reruns, skips proven links, and orders by severity first', () => {
    const s = loadSeed();
    const states = new Map<string, LinkState>(s.links.map((l) => [l.id, 'proven']));
    const byRef = (from: string, to: string) => s.links.find((l) => l.from === s.id[from] && l.to === s.id[to])!.id;
    states.set(byRef('T7', 'R6'), 'failed'); // severity 2
    states.set(byRef('R4', 'C2'), 'suspect'); // severity 3
    states.set(byRef('T5', 'R4'), 'unproven'); // severity 3
    const plan = planAfterR1(s, { reviewers: ['priya'] }, states);
    expect(show(s, plan)).toEqual(['rerun T5→R4 3', 'reconfirm R4→C2 3', 'rerun T7→R6 2']);
    expect(plan.map((p) => p.reason)).toEqual(['No run covers this link yet.', 'The evidence predates the current revisions.', 'The latest run failed.']);
    expect(plan[0].key).toBe(`${byRef('T5', 'R4')}:none`);
  });

  it('is deterministic: the same input gives the same keys and order', () => {
    const s = loadSeed();
    const a = planAfterR1(s, { reviewers: ['priya'] });
    const b = planAfterR1(s, { reviewers: ['priya'] });
    expect(b).toEqual(a);
  });
});

describe('selectTasks (spec 10, W1)', () => {
  it('creates a task once per key: a second call creates nothing and skips all six', () => {
    const s = loadSeed();
    const plan = planAfterR1(s, { reviewers: ['priya'] });
    const first = selectTasks(plan, new Set());
    expect(first.create.map((p) => p.key)).toEqual(plan.map((p) => p.key));
    expect(first).toMatchObject({ skipped: 0, deferred: 0 });
    const second = selectTasks(plan, new Set(first.create.map((p) => p.key)));
    expect(second).toEqual({ create: [], skipped: 6, deferred: 0 });
  });

  it(`creates at most ${MAX_TASKS_PER_CALL} tasks per call, in plan order`, () => {
    const plan = Array.from({ length: 30 }, (_, i) => ({ key: `${i}:c` }) as PlanEntry);
    const r = selectTasks(plan, new Set(['0:c']));
    expect(r.create).toHaveLength(25);
    expect(r.create[0].key).toBe('1:c');
    expect(r).toMatchObject({ skipped: 1, deferred: 4 });
    expect(MAX_TASKS_PER_CALL).toBe(25);
  });
});

describe('change authors', () => {
  it('excludes the authors of the latest semantic change on both ends, as the independence rule does', () => {
    const s = loadSeed();
    const r2Change: Change = { ...r1Change(s), id: 'chg-r2', artifactId: s.id.R2, actorId: 'priya', createdAt: '2026-12-19T07:00:00Z' };
    const plan = buildPlan({
      links: s.links,
      states: statesOf(s, seedEvidence(s), [r1Change(s), r2Change]),
      artifacts: s.artifacts,
      effSev: effectiveSeverity(s.artifacts, s.links),
      changes: [r1Change(s), r2Change],
      reviewers: ['marco', 'priya', 'dana'],
    });
    const r2r1 = plan.find((p) => p.link.from === s.id.R2 && p.link.to === s.id.R1)!;
    expect(r2r1.owner).toEqual({ accountId: 'dana', source: 'teamwork-graph' });
    expect(r2r1.key).toBe(`${r2r1.link.id}:chg-r2`); // the latest change on either end
  });
});

describe('plan order tie-breaks', () => {
  it('orders by issue keys (dependent, then depended-on), not by link id', () => {
    const art = (id: string, key: string, kind: 'test' | 'requirement') => ({ id, key, kind, projectId: 'P', revision: 1 });
    const artifacts = [art('ta', 'K-9', 'test'), art('tb', 'K-10', 'test'), art('r', 'K-1', 'requirement'), art('r2', 'K-20', 'requirement')];
    const links = [
      { id: 'L0', from: 'ta', to: 'r2', type: 'verifies' as const },
      { id: 'L1', from: 'tb', to: 'r', type: 'verifies' as const },
      { id: 'L2', from: 'ta', to: 'r', type: 'verifies' as const },
    ];
    const plan = buildPlan({
      links, states: new Map(), artifacts, effSev: new Map(), changes: [], reviewers: [],
    });
    expect(plan.map((p) => p.link.id)).toEqual(['L2', 'L0', 'L1']); // K-9→K-1, K-9→K-20, K-10→K-1
  });
});
