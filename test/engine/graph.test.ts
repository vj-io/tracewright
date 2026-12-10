// Status: run locally
// Engine spec section 2: kinds, link meaning, effective severity.
import { describe, expect, it } from 'vitest';
import { compareKeys, inferLink, kindOf } from '../../src/engine/graph';
import { effectiveSeverity, ownSeverity } from '../../src/engine/severity';
import type { Artifact, Kind, Link } from '../../src/engine/types';
import { loadSeed } from './seed';

describe('kindOf (spec 2.1)', () => {
  it('reads the kind from a kind label', () => {
    expect(kindOf({ labels: ['tw-requirement'] })).toEqual({ kind: 'requirement', conflict: false });
    expect(kindOf({ labels: ['x', 'tw-hazard'] })).toEqual({ kind: 'hazard', conflict: false });
    expect(kindOf({ labels: ['tw-control'] }).kind).toBe('control');
    expect(kindOf({ labels: ['tw-test'] }).kind).toBe('test');
  });

  it('falls back to the issue type name, case-insensitive', () => {
    expect(kindOf({ labels: [], issueTypeName: 'requirement' }).kind).toBe('requirement');
    expect(kindOf({ labels: [], issueTypeName: 'HAZARD' }).kind).toBe('hazard');
    expect(kindOf({ labels: [], issueTypeName: 'Risk Control' }).kind).toBe('control');
    expect(kindOf({ labels: [], issueTypeName: 'Test Case' }).kind).toBe('test');
    expect(kindOf({ labels: [], issueTypeName: 'Test' }).kind).toBe('test');
  });

  it('a label beats the issue type', () => {
    expect(kindOf({ labels: ['tw-hazard'], issueTypeName: 'Test' }).kind).toBe('hazard');
  });

  it('is not a trace item without a label or a known issue type', () => {
    expect(kindOf({ labels: ['other'], issueTypeName: 'Story' })).toEqual({ kind: null, conflict: false });
  });

  it('with two kind labels the order requirement, hazard, control, test decides, and flags a conflict', () => {
    expect(kindOf({ labels: ['tw-test', 'tw-control'] })).toEqual({ kind: 'control', conflict: true });
    expect(kindOf({ labels: ['tw-test', 'tw-requirement'] })).toEqual({ kind: 'requirement', conflict: true });
  });

  it('uses the project settings when given', () => {
    const settings = {
      kindLabels: { requirement: 'req', hazard: 'haz', control: 'rc', test: 'tc' },
      kindIssueTypes: { requirement: ['Spec'], hazard: [], control: [], test: ['Verification'] },
    };
    expect(kindOf({ labels: ['rc'] }, settings).kind).toBe('control');
    expect(kindOf({ labels: ['tw-control'] }, settings).kind).toBeNull();
    expect(kindOf({ labels: [], issueTypeName: 'verification' }, settings).kind).toBe('test');
  });
});

describe('ownSeverity (spec 2.1)', () => {
  it('is 1 without a severity label, and the highest label wins', () => {
    expect(ownSeverity([])).toBe(1);
    expect(ownSeverity(['tw-sev-2'])).toBe(2);
    expect(ownSeverity(['tw-sev-1', 'tw-sev-3', 'tw-sev-2'])).toBe(3);
  });

  it('uses custom severity labels when given', () => {
    expect(ownSeverity(['s3'], { '1': 's1', '2': 's2', '3': 's3' })).toBe(3);
  });
});

describe('inferLink (spec 2.2)', () => {
  const kinds: Record<string, Kind> = { T: 'test', R: 'requirement', R2: 'requirement', C: 'control', H: 'hazard' };
  const kindOfIssue = (issueId: string) => kinds[issueId] ?? null;
  const infer = (source: string, destination: string) =>
    inferLink({ id: 'L', sourceIssueId: source, destinationIssueId: destination }, kindOfIssue);

  const table: [string, string, Link['type'], string, string][] = [
    ['T', 'R', 'verifies', 'T', 'R'],
    ['T', 'C', 'verifies', 'T', 'C'],
    ['R', 'C', 'implements', 'R', 'C'],
    ['C', 'H', 'mitigates', 'C', 'H'],
    ['R', 'H', 'mitigates', 'R', 'H'],
  ];
  for (const [a, b, type, from, to] of table) {
    it(`${kinds[a]} + ${kinds[b]} is ${type} ${kinds[from]} → ${kinds[to]}, whatever the Jira direction`, () => {
      expect(infer(a, b)).toEqual({ id: 'L', from, to, type });
      expect(infer(b, a)).toEqual({ id: 'L', from, to, type });
    });
  }

  it('requirement + requirement is derives from the Jira source to the Jira destination', () => {
    expect(infer('R2', 'R')).toEqual({ id: 'L', from: 'R2', to: 'R', type: 'derives' });
    expect(infer('R', 'R2')).toEqual({ id: 'L', from: 'R', to: 'R2', type: 'derives' });
  });

  it('ignores every other pair, self links and non-trace items', () => {
    expect(infer('T', 'H')).toBeNull();
    expect(infer('H', 'H')).toBeNull();
    expect(infer('C', 'C')).toBeNull();
    expect(infer('T', 'T')).toBeNull();
    expect(infer('R', 'R')).toBeNull();
    expect(infer('R', 'unknown')).toBeNull();
  });

  it('the seed yields 23 links of the listed types (data model section 5)', () => {
    const s = loadSeed();
    const ref = Object.fromEntries(Object.entries(s.id).map(([r, i]) => [i, r]));
    const shown = s.links.map((l) => `${l.type} ${ref[l.from]}→${ref[l.to]}`);
    expect(shown).toEqual([
      'mitigates C1→H1', 'mitigates C2→H2', 'mitigates C3→H3', 'mitigates C4→H1',
      'implements R1→C1', 'implements R2→C1', 'implements R3→C4', 'implements R4→C2', 'implements R5→C2', 'implements R6→C3',
      'derives R2→R1', 'derives R3→R1',
      'verifies T1→R1', 'verifies T2→R1', 'verifies T3→R2', 'verifies T4→R3', 'verifies T5→R4', 'verifies T6→R5',
      'verifies T7→R6', 'verifies T8→R1', 'verifies T8→R3', 'verifies T9→R4', 'verifies T9→R5',
    ]);
  });
});

describe('effectiveSeverity (spec 2.3)', () => {
  it('inherits the highest reachable hazard severity down each chain of the seed', () => {
    const s = loadSeed();
    const eff = effectiveSeverity(s.artifacts, s.links);
    const of = (ref: string) => eff.get(s.id[ref]);
    expect([of('H1'), of('H2'), of('H3')]).toEqual([3, 3, 2]); // a hazard keeps its own
    expect([of('C1'), of('C3'), of('C4')]).toEqual([3, 2, 3]);
    expect([of('R1'), of('R2'), of('R3'), of('R6')]).toEqual([3, 3, 3, 2]);
    expect([of('T1'), of('T3'), of('T7'), of('T8'), of('T9')]).toEqual([3, 3, 2, 3, 3]);
    expect(of('R7')).toBe(1); // reaches no hazard
  });

  it('does not depend on link order and terminates on a cycle', () => {
    const art = (id: string, kind: Kind, severity?: 1 | 2 | 3): Artifact => ({
      id, key: id, kind, projectId: 'P', revision: 1, severity,
    });
    const artifacts = [art('H', 'hazard', 2), art('C', 'control'), art('A', 'requirement'), art('B', 'requirement'), art('T', 'test')];
    const links: Link[] = [
      { id: '1', from: 'T', to: 'B', type: 'verifies' },
      { id: '2', from: 'B', to: 'A', type: 'derives' },
      { id: '3', from: 'A', to: 'B', type: 'derives' },
      { id: '4', from: 'A', to: 'C', type: 'implements' },
      { id: '5', from: 'C', to: 'H', type: 'mitigates' },
    ];
    const eff = effectiveSeverity(artifacts, links);
    expect(Object.fromEntries(eff)).toEqual({ H: 2, C: 2, A: 2, B: 2, T: 2 });
    expect(Object.fromEntries(effectiveSeverity(artifacts, [...links].reverse()))).toEqual(Object.fromEntries(eff));
  });
});

describe('compareKeys', () => {
  it('orders issue keys by number, so VENT-9 comes before VENT-10', () => {
    expect(['VENT-10', 'VENT-9', 'ABC-2', 'VENT-1'].sort(compareKeys)).toEqual(['ABC-2', 'VENT-1', 'VENT-9', 'VENT-10']);
  });

  it('decides at the first differing number, and reads leading zeros as the same number', () => {
    expect(compareKeys('20013:chg-z', '20014:chg-a')).toBeLessThan(0);
    expect(compareKeys('A-07-B', 'A-7-A')).toBeGreaterThan(0);
    expect(compareKeys('VENT-1', 'VENT-1-A')).toBeLessThan(0);
    expect(compareKeys('VENT-8', 'VENT-8')).toBe(0);
  });
});
