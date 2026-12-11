// Status: run locally
// Engine spec sections 5, 6 and 7: revisions, coverage, proof state, independence.
import { describe, expect, it } from 'vitest';
import {
  checkIndependence,
  escalate,
  latestChangesOnLink,
  openChangesOnLink,
  latestSemanticChange,
  linkState,
  revisionAt,
  stampCovers,
  stampLink,
} from '../../src/engine/proof';
import type { Change, Evidence, Link } from '../../src/engine/types';
import { loadSeed, seedEvidence } from './seed';

// R requirement, C control, T test. T verifies R, R implements C.
const verifies: Link = { id: 'L1', from: 'T', to: 'R', type: 'verifies' };
const implementsLink: Link = { id: 'L2', from: 'R', to: 'C', type: 'implements' };
const T0 = '2026-12-01T10:00:00Z';
const T1 = '2026-12-02T10:00:00Z';
const T2 = '2026-12-03T10:00:00Z';
const T3 = '2026-12-04T10:00:00Z';

const change = (over: Partial<Change> & Pick<Change, 'id' | 'artifactId'>): Change => ({
  classification: 'semantic',
  fromRevision: 1,
  toRevision: 2,
  actorId: 'marco',
  createdAt: T1,
  ...over,
});
const run = (id: string, result: 'pass' | 'fail', runAt: string, covers: Record<string, number>, recordedAt = runAt): Evidence => ({
  id, kind: 'run', testId: 'T', result, covers, runAt, recordedAt,
});
const onLink = (id: string, kind: 'attestation' | 'baseline', link: Link, covers: Record<string, number>, at: string): Evidence => ({
  id, kind, linkId: link.id, result: 'pass', covers, runAt: at, recordedAt: at, actorId: kind === 'attestation' ? 'priya' : undefined,
});

// The state of every link from revisions derived from the changes, as recompute will do it.
function stateOf(link: Link, evidence: Evidence[], changes: Change[]) {
  const revisionOf = (id: string) => revisionAt(id, '9999-12-31T00:00:00Z', changes);
  return linkState(link, { revisionOf, evidence, changes });
}

const baseEvidence = [run('run0', 'pass', T0, { T: 1, R: 1 }), onLink('base0', 'baseline', implementsLink, { R: 1, C: 1 }, T0)];
const rChange = change({ id: 'chg1', artifactId: 'R' });

describe('revisionAt (spec 5)', () => {
  it('is 1 with no semantic change', () => {
    expect(revisionAt('R', T3, [])).toBe(1);
    expect(revisionAt('R', T3, [change({ id: 'e', artifactId: 'R', classification: 'editorial', toRevision: 1 })])).toBe(1);
  });

  it('is the to_revision of the latest semantic change effective at or before the time', () => {
    const changes = [rChange, change({ id: 'chg2', artifactId: 'R', fromRevision: 2, toRevision: 3, createdAt: T3 })];
    expect(revisionAt('R', T0, changes)).toBe(1);
    expect(revisionAt('R', T1, changes)).toBe(2);
    expect(revisionAt('R', T2, changes)).toBe(2);
    expect(revisionAt('R', T3, changes)).toBe(3);
    expect(revisionAt('C', T3, changes)).toBe(1);
  });

  it('counts an escalation from the escalation time, not the edit time', () => {
    const escalated = change({
      id: 'e', artifactId: 'R', classification: 'semantic', toRevision: 2, createdAt: T1, escalatedAt: T3, escalatedBy: 'priya',
    });
    expect(revisionAt('R', T2, [escalated])).toBe(1);
    expect(revisionAt('R', T3, [escalated])).toBe(2);
  });

  it('reads a time without a zone as UTC and compares instants, not strings', () => {
    expect(revisionAt('R', '2026-12-02T10:00:00.000Z', [change({ id: 'c', artifactId: 'R', createdAt: '2026-12-02T10:00:00' })])).toBe(2);
    expect(revisionAt('R', '2026-12-02T15:29:59+05:30', [rChange])).toBe(1);
    expect(() => revisionAt('R', 'yesterday', [rChange])).toThrow(/time/);
  });
});

describe('stamping covers (spec 6)', () => {
  const linked = (at: string) => [{ id: 'R', linkedAt: at }, { id: 'X', linkedAt: at }];
  const tChange = (createdAt: string) => change({ id: 'tchg', artifactId: 'T', createdAt });

  it('stamps the test at run time and each target at the revision the test was written for', () => {
    // A late report: run time before the change.
    expect(stampCovers('T', linked(T0), T0, [rChange])).toEqual({ T: 1, R: 1, X: 1 });
    // A re-run after R changed, of a test nobody updated: R stays at the revision the test was written for.
    expect(stampCovers('T', linked(T0), T2, [rChange])).toEqual({ T: 1, R: 1, X: 1 });
    // The test changed in meaning after R changed: the run covers R's new text.
    expect(stampCovers('T', linked(T0), T3, [rChange, tChange(T2)])).toEqual({ T: 2, R: 2, X: 1 });
    // The test changed before R did: still written for R's old text.
    expect(stampCovers('T', linked(T0), T3, [rChange, tChange('2026-12-01T12:00:00Z')])).toEqual({ T: 2, R: 1, X: 1 });
    // The link was made after R changed: whoever linked them took the test to cover the current text.
    expect(stampCovers('T', linked(T2), T3, [rChange])).toEqual({ T: 1, R: 2, X: 1 });
  });

  it('with the independence rule, a test edit by the author of the item change does not re-prove it', () => {
    // marco changed R, then edited T himself (judges' probe, round 6): his run still covers R's old text.
    expect(stampCovers('T', linked(T0), T3, [rChange, tChange(T2)], true)).toEqual({ T: 2, R: 1, X: 1 });
    // The rule off (one person testing alone): his edit counts.
    expect(stampCovers('T', linked(T0), T3, [rChange, tChange(T2)], false)).toEqual({ T: 2, R: 2, X: 1 });
    // lee updated the test: the run covers R's new text.
    const lee = change({ id: 'tlee', artifactId: 'T', createdAt: T2, actorId: 'lee' });
    expect(stampCovers('T', linked(T0), T3, [rChange, lee], true)).toEqual({ T: 2, R: 2, X: 1 });
    // marco's later edit is skipped, lee's earlier one still counts; X never changed, so it stays at 1.
    const marcoLater = change({ id: 'tmarco', artifactId: 'T', fromRevision: 2, toRevision: 3, createdAt: '2026-12-03T12:00:00Z' });
    expect(stampCovers('T', linked(T0), T3, [rChange, lee, marcoLater], true)).toEqual({ T: 3, R: 2, X: 1 });
  });

  it('an attestation or baseline covers both ends at their current revisions', () => {
    expect(stampLink(implementsLink, (id) => (id === 'R' ? 2 : 5))).toEqual({ R: 2, C: 5 });
  });
});

describe('linkState (spec 7)', () => {
  it('is unproven with no candidates; a run that does not cover the target is not a candidate', () => {
    expect(stateOf(verifies, [], [])).toEqual({ state: 'unproven' });
    expect(stateOf(verifies, [run('r', 'pass', T0, { T: 1, OTHER: 1 })], []).state).toBe('unproven');
    expect(stateOf(implementsLink, [], []).state).toBe('unproven');
  });

  it('is proven by a passing run or a baseline at the current revisions, and names the evidence', () => {
    expect(stateOf(verifies, baseEvidence, [])).toEqual({ state: 'proven', provenBy: baseEvidence[0] });
    expect(stateOf(implementsLink, baseEvidence, [])).toEqual({ state: 'proven', provenBy: baseEvidence[1] });
  });

  it('a semantic change to an item makes every link touching it suspect, in both directions', () => {
    expect(stateOf(verifies, baseEvidence, [rChange])).toEqual({ state: 'suspect', suspectChangeId: 'chg1' });
    expect(stateOf(implementsLink, baseEvidence, [rChange])).toEqual({ state: 'suspect', suspectChangeId: 'chg1' });
  });

  it('an editorial change alters no state', () => {
    const editorial = change({ id: 'e', artifactId: 'R', classification: 'editorial', toRevision: 1 });
    expect(stateOf(verifies, baseEvidence, [editorial]).state).toBe('proven');
    expect(stateOf(implementsLink, baseEvidence, [editorial]).state).toBe('proven');
  });

  it('a passing run of a test updated after the change re-proves the verifies link; the design link stays suspect', () => {
    const tUpdate = change({ id: 'tchg', artifactId: 'T', createdAt: T2 });
    const fresh = run('run1', 'pass', T3, stampCovers('T', [{ id: 'R', linkedAt: T0 }], T3, [rChange, tUpdate]));
    expect(stateOf(verifies, [...baseEvidence, fresh], [rChange, tUpdate])).toEqual({ state: 'proven', provenBy: fresh });
    expect(stateOf(implementsLink, [...baseEvidence, fresh], [rChange, tUpdate]).state).toBe('suspect');
  });

  it('a passing re-run of a test nobody updated after the change does not re-prove it', () => {
    const rerun = run('rerun', 'pass', T2, stampCovers('T', [{ id: 'R', linkedAt: T0 }], T2, [rChange]));
    expect(stateOf(verifies, [...baseEvidence, rerun], [rChange])).toEqual({ state: 'suspect', suspectChangeId: 'chg1' });
  });

  it('a passing run whose run time is before the change does not, even when recorded after it', () => {
    const late = run('late', 'pass', T0, stampCovers('T', [{ id: 'R', linkedAt: T0 }], T0, [rChange]), T2);
    expect(stateOf(verifies, [...baseEvidence, late], [rChange])).toEqual({ state: 'suspect', suspectChangeId: 'chg1' });
  });

  it('a run that declares an older revision (bench covers) does not prove the current link, whatever its run time', () => {
    const oldFirmware = run('old', 'pass', T2, { T: 1, R: 1 });
    expect(stateOf(verifies, [...baseEvidence, oldFirmware], [rChange])).toEqual({ state: 'suspect', suspectChangeId: 'chg1' });
    const current = run('new', 'pass', T2, { T: 1, R: 2 });
    expect(stateOf(verifies, [...baseEvidence, current], [rChange])).toEqual({ state: 'proven', provenBy: current });
  });

  it('a failing latest run makes the link failed whatever the revisions are', () => {
    expect(stateOf(verifies, [...baseEvidence, run('f', 'fail', T2, { T: 1, R: 2 })], [rChange]).state).toBe('failed');
    expect(stateOf(verifies, [...baseEvidence, run('f', 'fail', T2, { T: 1, R: 1 })], []).state).toBe('failed');
  });

  it('takes the latest candidate by run time, then by record time', () => {
    const earlyFail = run('a', 'fail', T1, { T: 1, R: 1 }, T3);
    const laterPass = run('b', 'pass', T2, { T: 1, R: 1 }, T2);
    expect(stateOf(verifies, [earlyFail, laterPass], []).state).toBe('proven');
    const samePass = run('c', 'pass', T2, { T: 1, R: 1 }, T2);
    const sameRecordedLaterFail = run('d', 'fail', T2, { T: 1, R: 1 }, T3);
    expect(stateOf(verifies, [sameRecordedLaterFail, samePass], []).state).toBe('failed');
  });

  it('an attestation re-proves a design link after the change; a test link only a run proves', () => {
    const attest = onLink('att', 'attestation', implementsLink, { R: 2, C: 1 }, T2);
    expect(stateOf(implementsLink, [...baseEvidence, attest], [rChange])).toEqual({ state: 'proven', provenBy: attest });
    // A person's note never stands in for a test result (judges' probe, round 6): not after a change, not over a failed run.
    const attestV = onLink('attV', 'attestation', verifies, { T: 1, R: 2 }, T2);
    expect(stateOf(verifies, [...baseEvidence, attestV], [rChange]).state).toBe('suspect');
    const failedRun = run('f', 'fail', T2, { T: 1, R: 1 }, T2);
    const noteAfterFail = onLink('attF', 'attestation', verifies, { T: 1, R: 1 }, T3);
    expect(stateOf(verifies, [failedRun, noteAfterFail], []).state).toBe('failed');
  });

  it('a failing attestation never proves a design link (conservative)', () => {
    const failed = { ...onLink('att', 'attestation', implementsLink, { R: 1, C: 1 }, T2), result: 'fail' as const };
    expect(stateOf(implementsLink, [...baseEvidence, failed], []).state).toBe('failed');
  });

  it('suspectChangeId is the latest semantic change on either end that the evidence predates', () => {
    const cChange = change({ id: 'chgC', artifactId: 'C', createdAt: T3, actorId: 'lee' });
    expect(stateOf(implementsLink, baseEvidence, [rChange, cChange]).suspectChangeId).toBe('chgC');
    const attest = onLink('att', 'attestation', implementsLink, { R: 2, C: 1 }, T2);
    expect(stateOf(implementsLink, [attest], [rChange, cChange]).suspectChangeId).toBe('chgC');
    const attestBoth = onLink('att2', 'attestation', implementsLink, { R: 1, C: 2 }, T3);
    expect(stateOf(implementsLink, [attestBoth], [rChange, cChange]).suspectChangeId).toBe('chg1');
  });
});

describe('independence (spec 6)', () => {
  it('refuses the author of the latest semantic change on either end', () => {
    expect(checkIndependence(implementsLink, 'marco', [rChange], true)).toEqual({
      allowed: false, code: 'INDEPENDENCE_VIOLATION', changeId: 'chg1',
    });
    const derives: Link = { id: 'L3', from: 'R2', to: 'R', type: 'derives' };
    expect(checkIndependence(derives, 'marco', [rChange], true).allowed).toBe(false);
  });

  it('refuses the author of any change since the last confirmation, not only the latest; allows authors of covered changes', () => {
    expect(checkIndependence(implementsLink, 'priya', [rChange], true)).toEqual({ allowed: true });
    const newer = change({ id: 'chg2', artifactId: 'R', fromRevision: 2, toRevision: 3, createdAt: T2, actorId: 'lee' });
    // Someone else's later one-word edit does not let marco sign off his own 20 → 30 change (judges' probe, round 6).
    expect(checkIndependence(implementsLink, 'marco', [rChange, newer], true)).toMatchObject({ allowed: false, changeId: 'chg1' });
    expect(checkIndependence(implementsLink, 'lee', [rChange, newer], true)).toMatchObject({ allowed: false, changeId: 'chg2' });
    // A confirmation already covers revision 2: only lee's revision 3 is open.
    expect(checkIndependence(implementsLink, 'marco', [rChange, newer], true, { R: 2, C: 1 })).toEqual({ allowed: true });
    expect(openChangesOnLink(implementsLink, [rChange, newer], { R: 2, C: 1 }).map((c) => c.id)).toEqual(['chg2']);
  });

  it('with the rule off, allows the author and reports the waived change for the audit log', () => {
    expect(checkIndependence(implementsLink, 'marco', [rChange], false)).toEqual({ allowed: true, waivedChangeId: 'chg1' });
    expect(checkIndependence(implementsLink, 'priya', [rChange], false)).toEqual({ allowed: true });
  });

  it('latestChangesOnLink lists the latest change on each end, latest first', () => {
    const cChange = change({ id: 'chgC', artifactId: 'C', createdAt: T3, actorId: 'lee' });
    expect(latestChangesOnLink(implementsLink, [rChange, cChange]).map((c) => c.id)).toEqual(['chgC', 'chg1']);
    expect(checkIndependence(implementsLink, 'marco', [rChange, { ...cChange, actorId: 'marco' }], true)).toMatchObject({ changeId: 'chgC' });
  });

  it('latestSemanticChange ignores editorial changes and changes after the given time', () => {
    const editorial = change({ id: 'e', artifactId: 'R', classification: 'editorial', toRevision: 1, createdAt: T3 });
    expect(latestSemanticChange('R', [rChange, editorial])?.id).toBe('chg1');
    expect(latestSemanticChange('R', [rChange], T0)).toBeUndefined();
  });
});

describe('escalation (spec 4.4)', () => {
  const editorial = change({ id: 'e', artifactId: 'R', classification: 'editorial', toRevision: 1 });

  it('raises the revision from the escalation time', () => {
    expect(escalate(editorial, 1, { by: 'priya', reason: 'The limit wording matters.', at: T2 })).toEqual({
      ...editorial,
      classification: 'semantic',
      toRevision: 2,
      escalatedAt: T2,
      escalatedBy: 'priya',
      escalationReason: 'The limit wording matters.',
    });
  });

  it('goes above the current revision when later changes exist, and cannot escalate twice or a semantic change', () => {
    expect(escalate(editorial, 3, { by: 'priya', reason: 'r', at: T2 })?.toRevision).toBe(4);
    expect(escalate(rChange, 2, { by: 'priya', reason: 'r', at: T2 })).toBeNull();
  });

  it('escalating the R6 typo fix makes R6→C3 and T7→R6 suspect (testing strategy section 3)', () => {
    const s = loadSeed();
    const evidence = seedEvidence(s);
    const typo = change({ id: 'typo', artifactId: s.id.R6, classification: 'editorial', toRevision: 1, createdAt: T1 });
    const escalated = escalate(typo, 1, { by: 'priya', reason: 'Wording matters here.', at: T2 });
    if (!escalated) throw new Error('escalation refused');
    const suspect = s.links.filter((l) => stateOf(l, evidence, [escalated]).state !== 'proven');
    const ref = Object.fromEntries(Object.entries(s.id).map(([r, i]) => [i, r]));
    expect(suspect.map((l) => `${ref[l.from]}→${ref[l.to]}`)).toEqual(['R6→C3', 'T7→R6']);
    expect(revisionAt(s.id.R6, T3, [escalated])).toBe(2);
    expect(s.links.filter((l) => stateOf(l, evidence, [typo]).state !== 'proven')).toEqual([]);
  });
});
