// Status: run locally
// Acceptance gate G1: the PRD section 7 reference scenario on the VX-200 seed, run through the
// public engine API the way the recompute consumer will use it. Expected numbers come from
// names.json → scenarioExpected, not from this file.
import { describe, expect, it } from 'vitest';
import names from '../../names.json';
import {
  buildCone,
  buildContent,
  buildPlan,
  checkIndependence,
  classify,
  computeReadiness,
  contentHash,
  effectiveSeverity,
  linkState,
  selectTasks,
  stampCovers,
  stampLink,
  type Change,
  type Evidence,
  type Link,
} from '../../src/engine';
import { adf, loadSeed, PROJECT_ID, REGISTERED_AT, refOf, seedEvidence, VERSION } from './seed';

const expected = names.scenarioExpected;

// A minimal in-memory ledger standing in for SQL, driven step by step.
function ledger() {
  const s = loadSeed();
  const evidence: Evidence[] = seedEvidence(s);
  const changes: Change[] = [];
  const ref = refOf(s);
  const effSev = effectiveSeverity(s.artifacts, s.links);
  const artifact = (r: string) => s.artifacts.find((a) => a.id === s.id[r])!;
  const revisionOf = (id: string) => s.artifacts.find((a) => a.id === id)!.revision;
  const linkOf = (from: string, to: string) => s.links.find((l) => l.from === s.id[from] && l.to === s.id[to])!;
  const show = (l: Link) => `${ref[l.from]}→${ref[l.to]}`;

  function states() {
    return new Map(s.links.map((l) => [l.id, linkState(l, { revisionOf, evidence, changes }).state]));
  }

  function readiness() {
    return computeReadiness({ projectId: PROJECT_ID, fixVersion: VERSION }, s.artifacts, s.links, states(), effSev);
  }

  /** A user edits the description; recompute hashes, classifies and bumps the revision on semantic changes. */
  function edit(r: string, find: string, replace: string, actorId: string, at: string, id: string) {
    const a = artifact(r);
    const description = s.description[a.id];
    expect(description).toContain(find); // the real seed text
    const before = s.content[a.id];
    const after = buildContent(s.summary[a.id], adf(description.replace(find, replace)));
    expect(contentHash(after)).not.toBe(contentHash(before));
    const result = classify(before, after);
    const semantic = result.classification === 'semantic';
    const change: Change = {
      id, artifactId: a.id, classification: result.classification, fromRevision: a.revision,
      toRevision: a.revision + (semantic ? 1 : 0), actorId, createdAt: at,
    };
    changes.push(change);
    a.revision = change.toRevision;
    s.content[a.id] = after;
    s.description[a.id] = description.replace(find, replace);
    return { change, ...result };
  }

  /**
   * The bench posts a run. With `declared` it names the revisions it tested (`covers`), the current ones;
   * without, recompute stamps the revisions the test was written for (all links were made at seed time).
   */
  function run(test: string, result: 'pass' | 'fail', runAt: string, declared = true) {
    const testId = s.id[test];
    const targets = s.links.filter((l) => l.type === 'verifies' && l.from === testId).map((l) => l.to);
    const covers = declared
      ? Object.fromEntries([testId, ...targets].map((id) => [id, revisionOf(id)]))
      : stampCovers(testId, targets.map((id) => ({ id, linkedAt: REGISTERED_AT })), runAt, changes);
    const e: Evidence = { id: `run-${test}-${runAt}`, kind: 'run', testId, result, covers, runAt, recordedAt: runAt };
    evidence.push(e);
    return e;
  }

  /** A person confirms a design link; refused when not independent. */
  function attest(link: Link, actorId: string, at: string) {
    const check = checkIndependence(link, actorId, changes, true);
    if (!check.allowed) return check;
    evidence.push({
      id: `att-${link.id}-${actorId}`, kind: 'attestation', linkId: link.id, result: 'pass',
      covers: stampLink(link, revisionOf), runAt: at, recordedAt: at, actorId,
    });
    return check;
  }

  return { s, evidence, changes, effSev, artifact, linkOf, show, states, readiness, edit, run, attest };
}

const pick = ({ proven, suspect, failed, unproven }: { proven: number; suspect: number; failed: number; unproven: number }) => ({
  proven, suspect, failed, unproven,
});

// The steps share one ledger and run in order (Vitest runs the tests of a file sequentially).
describe('reference scenario (PRD section 7, gate G1)', () => {
  const L = ledger();
  const nonProven = () => L.s.links.filter((l) => L.states().get(l.id) !== 'proven').map(L.show);

  it('step 0, seed: 24 units, 23 proven, 1 unproven (the R7 gap), 95%', () => {
    const r = L.readiness();
    expect(r.counts).toEqual({ units: expected.seed.units, ...pick(expected.seed) });
    expect(r.percent).toBe(expected.seed.percent);
    expect(L.s.artifacts).toHaveLength(23);
    expect(L.s.links).toHaveLength(23);
  });

  it('step 1, R6 "adjustible" → "adjustable": editorial spelling fix, no revision, 95%', () => {
    const { change, classification, reasons } = L.edit('R6', 'adjustible', 'adjustable', 'marco', '2026-12-19T06:00:00Z', 'chg-1');
    expect(classification).toBe(expected.afterR6TypoFix.classification);
    expect(reasons).toEqual([{ rule: 'SPELLING', before: 'adjustible', after: 'adjustable' }]);
    expect(change.toRevision).toBe(1);
    expect(L.artifact('R6').revision).toBe(1);
    expect(nonProven()).toEqual([]);
    expect(L.readiness().percent).toBe(expected.afterR6TypoFix.percent);
  });

  it('step 2, R1 "within 20 s" → "within 30 s" by Marco: semantic NUMBER 20→30, six links suspect, 70%', () => {
    const before = L.readiness().percent;
    const { change, classification, reasons } = L.edit('R1', 'within 20 s', 'within 30 s', 'marco', '2026-12-19T06:02:11Z', 'chg-2');
    expect(classification).toBe(expected.afterR1Change.classification);
    expect(reasons).toEqual([{ rule: 'NUMBER', before: '20', after: '30' }]);
    expect(L.artifact('R1').revision).toBe(2);
    expect(nonProven()).toEqual(['R1→C1', 'R2→R1', 'R3→R1', 'T1→R1', 'T2→R1', 'T8→R1']);
    const r = L.readiness();
    expect(pick(r.counts)).toEqual(pick(expected.afterR1Change));
    expect(r.percent).toBe(expected.afterR1Change.percent);
    expect([before, r.percent]).toEqual([95, 70]);

    const cone = buildCone(change.artifactId, L.s.artifacts, L.s.links, L.states(), L.effSev);
    expect(cone.nodes).toHaveLength(expected.afterR1Change.coneNodes);
    expect(cone.score).toBe(expected.afterR1Change.score);

    const plan = buildPlan({
      links: L.s.links, states: L.states(), artifacts: L.s.artifacts, effSev: L.effSev, changes: L.changes, reviewers: ['marco', 'priya'],
    });
    expect(plan.map((p) => `${p.type} ${L.show(p.link)}`)).toEqual([
      'rerun T1→R1', 'rerun T2→R1', 'rerun T8→R1', 'reconfirm R1→C1', 'reconfirm R2→R1', 'reconfirm R3→R1',
    ]);
    const first = selectTasks(plan, new Set());
    const again = selectTasks(plan, new Set(first.create.map((p) => p.key)));
    expect([first.create.length, again.create.length, again.skipped]).toEqual([6, 0, 6]); // W1: 6 tasks, not 12
  });

  it('a re-run of T1, unchanged since R1 changed, that names no revision proves nothing: still 70%', () => {
    const rerun = L.run('T1', 'pass', '2026-12-19T06:10:00Z', false);
    expect(rerun.covers).toEqual({ [L.s.id.T1]: 1, [L.s.id.R1]: 1 });
    expect(L.states().get(L.linkOf('T1', 'R1').id)).toBe('suspect');
    expect(L.readiness().percent).toBe(expected.afterR1Change.percent);
  });

  it('step 3, T1 pass, T2 pass, T8 fail after the change: 18 proven, 3 suspect, 2 failed, 75%', () => {
    const t1 = L.run('T1', 'pass', '2026-12-19T06:12:00Z');
    L.run('T2', 'pass', '2026-12-19T06:12:00Z');
    L.run('T8', 'fail', '2026-12-19T06:12:00Z');
    expect(t1.covers).toEqual({ [L.s.id.T1]: 1, [L.s.id.R1]: 2 });
    const t1r1 = L.linkOf('T1', 'R1');
    expect(linkState(t1r1, { revisionOf: (id) => L.s.artifacts.find((a) => a.id === id)!.revision, evidence: L.evidence, changes: L.changes }))
      .toEqual({ state: 'proven', provenBy: t1 });
    expect(L.states().get(L.linkOf('T8', 'R1').id)).toBe('failed');
    expect(L.states().get(L.linkOf('T8', 'R3').id)).toBe('failed');
    const r = L.readiness();
    expect(pick(r.counts)).toEqual(pick(expected.afterT1T2PassT8Fail));
    expect(r.percent).toBe(expected.afterT1T2PassT8Fail.percent);
  });

  it('step 4, T8 pass: 20 proven, 3 suspect, 83%', () => {
    L.run('T8', 'pass', '2026-12-19T06:20:00Z');
    const r = L.readiness();
    expect(pick(r.counts)).toEqual(pick(expected.afterT8Pass));
    expect(r.percent).toBe(expected.afterT8Pass.percent);
    expect(nonProven()).toEqual(['R1→C1', 'R2→R1', 'R3→R1']);
  });

  it('step 5, Marco is refused; Priya confirms the three design links: 23 proven, 95%', () => {
    const design = [L.linkOf('R1', 'C1'), L.linkOf('R2', 'R1'), L.linkOf('R3', 'R1')];
    expect(L.attest(design[0], 'marco', '2026-12-19T06:25:00Z')).toEqual({
      allowed: false, code: 'INDEPENDENCE_VIOLATION', changeId: 'chg-2',
    });
    expect(L.evidence.filter((e) => e.kind === 'attestation')).toHaveLength(0); // no evidence row on refusal
    for (const link of design) expect(L.attest(link, 'priya', '2026-12-19T06:30:00Z')).toEqual({ allowed: true });
    const r = L.readiness();
    expect(pick(r.counts)).toEqual(pick(expected.afterThreeLinksConfirmed));
    expect(r.percent).toBe(expected.afterThreeLinksConfirmed.percent);
    expect(r.gate).toBe('not-ready'); // the R7 gap remains (PRD J5)
    expect(r.gaps).toEqual([{ rule: 'NO_TEST', artifactId: L.s.id.R7 }]);
  });

  it('reads 95, 95, 70, 75, 83, 95 across the six steps', () => {
    expect([
      expected.seed.percent, expected.afterR6TypoFix.percent, expected.afterR1Change.percent,
      expected.afterT1T2PassT8Fail.percent, expected.afterT8Pass.percent, expected.afterThreeLinksConfirmed.percent,
    ]).toEqual([95, 95, 70, 75, 83, 95]);
  });
});
