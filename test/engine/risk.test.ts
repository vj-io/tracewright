// Status: run locally
// Change risk: a semantic change is high risk unless every rule hit says only wording moved.
import { describe, expect, it } from 'vitest';
import { classify } from '../../src/engine/classify';
import { buildCone } from '../../src/engine/impact';
import { buildPlan } from '../../src/engine/plan';
import { renderImpactRecord } from '../../src/engine/record';
import { changeRisk } from '../../src/engine/risk';
import { effectiveSeverity } from '../../src/engine/severity';
import type { Change, RuleHit } from '../../src/engine/types';
import { loadSeed, r1Change, refOf, seedEvidence, statesOf } from './seed';

const riskOf = (before: string, after: string, protectedTerms?: string[]) => {
  const r = classify(before, after, { protectedTerms });
  return changeRisk(r.classification, r.reasons);
};

describe('changeRisk', () => {
  it('a number change is high', () => {
    expect(riskOf('The alarm sounds within 20 s.', 'The alarm sounds within 45 s.')).toBe('high');
  });

  it('"shall" to "should" is high', () => {
    expect(riskOf('The alarm shall sound.', 'The alarm should sound.')).toBe('high');
  });

  it('an added negation is high', () => {
    expect(riskOf('The valve shall open.', 'The valve shall not open.')).toBe('high');
  });

  it('pure rewording is low', () => {
    expect(classify('The alarm sounds', 'The alarm is sounded').classification).toBe('semantic');
    expect(riskOf('The alarm sounds', 'The alarm is sounded')).toBe('low');
  });

  it('a protected term changed is high, through its own rule hit', () => {
    const r = classify('Connect the Pulsr sensor.', 'Connect the Pulse sensor.', { protectedTerms: ['Pulsr'] });
    expect(r).toEqual({ classification: 'semantic', reasons: [{ rule: 'PROTECTED_TERM', before: 'pulsr', after: 'pulse' }] });
    expect(changeRisk(r.classification, r.reasons)).toBe('high');
    expect(riskOf('Use the VentCo hose.', 'Use the hose.', ['VentCo'])).toBe('high'); // removed
    expect(riskOf('Use the hose.', 'Use the VentCo hose.', ['VentCo'])).toBe('high'); // added
    // Without the term the same edit is wording only.
    expect(riskOf('Use the VentCo hose.', 'Use the hose.')).toBe('low');
  });

  it('a change stored before the PROTECTED_TERM rule existed still ranks from its hits', () => {
    expect(changeRisk('semantic', [{ rule: 'WORD_CHANGED', before: 'ventco', after: 'airco' }])).toBe('low');
    expect(changeRisk('semantic', [{ rule: 'UNIT', before: 'ms', after: 's' }])).toBe('high');
  });

  it('text too large to diff is high', () => {
    const r = classify(`${'word '.repeat(4001)}end`, `${'word '.repeat(4001)}fin`);
    expect(r.reasons).toEqual([{ rule: 'WORD_CHANGED' }]);
    expect(changeRisk(r.classification, r.reasons)).toBe('high');
  });

  it('an editorial change has no risk', () => {
    expect(riskOf('adjustible', 'adjustable')).toBeUndefined();
    expect(riskOf('within 20s', 'within 20 s')).toBeUndefined();
  });

  it('a change a person escalated is high, whatever its hits', () => {
    expect(changeRisk('semantic', [{ rule: 'SPELLING', before: 'adjustible', after: 'adjustable' }], true)).toBe('high');
    expect(changeRisk('semantic', [{ rule: 'WORD_ADDED', after: 'immediately' }], true)).toBe('high');
  });

  it('a semantic change with no hits recorded is high, not reworded', () => {
    expect(changeRisk('semantic', [])).toBe('high');
  });
});

describe('plan order with risk', () => {
  // R4 (severity 3) and R6 (severity 2) change a number or a modal verb; R1 (severity 3) is only reworded.
  function plan() {
    const s = loadSeed();
    const at = (min: number) => `2026-12-19T06:${String(min).padStart(2, '0')}:00Z`;
    const change = (ref: string, min: number, reasons: RuleHit[]): Change => ({
      ...r1Change(s),
      id: `chg-${ref}`,
      artifactId: s.id[ref],
      createdAt: at(min),
      reasons,
    });
    const changes = [
      change('R1', 10, [{ rule: 'WORD_CHANGED', before: 'raise', after: 'sound' }]),
      change('R4', 20, [{ rule: 'NUMBER', before: '40', after: '45' }]),
      change('R6', 30, [{ rule: 'MODAL', before: 'shall', after: 'should' }]),
    ];
    const entries = buildPlan({
      links: s.links,
      states: statesOf(s, seedEvidence(s), changes),
      artifacts: s.artifacts,
      effSev: effectiveSeverity(s.artifacts, s.links),
      changes,
      reviewers: ['priya'],
    });
    const ref = refOf(s);
    return entries.map((p) => ({ line: `${p.type} ${ref[p.link.from]}→${ref[p.link.to]} ${p.severity} ${p.risk}`, reason: p.reason }));
  }

  it('sorts severity first, then high risk before low, then reruns before reconfirms and keys', () => {
    expect(plan().map((p) => p.line)).toEqual([
      'rerun T5→R4 3 high',
      'rerun T9→R4 3 high',
      'reconfirm R4→C2 3 high',
      'rerun T1→R1 3 low',
      'rerun T2→R1 3 low',
      'rerun T8→R1 3 low',
      'reconfirm R1→C1 3 low',
      'reconfirm R2→R1 3 low',
      'reconfirm R3→R1 3 low',
      'rerun T7→R6 2 high',
      'reconfirm R6→C3 2 high',
    ]);
  });

  it('a words-only change says so: a design link closes with a note, a test link still needs a run; a high-risk one keeps the plain reason', () => {
    const reasons = new Map(plan().map((p) => [p.line, p.reason]));
    expect(reasons.get('rerun T1→R1 3 low')).toBe(
      'Words changed only: VENT-8 changed to revision 2. Re-run VENT-15 after updating it, or with the bench naming revision 2.',
    );
    expect(reasons.get('reconfirm R2→R1 3 low')).toBe('Words changed only: VENT-8 changed to revision 2. A reviewer can confirm the link with a note.');
    expect(reasons.get('rerun T5→R4 3 high')).toBe(
      'VENT-11 changed to revision 2. Update VENT-19 for it and re-run it, or have the bench name revision 2.',
    );
    expect(reasons.get('reconfirm R4→C2 3 high')).toBe('VENT-11 changed to revision 2.');
  });

  it('a link that is failed or unproven, not suspect, carries no risk', () => {
    const s = loadSeed();
    const link = s.links.find((l) => l.from === s.id.T5)!;
    const [entry] = buildPlan({
      links: [link],
      states: new Map([[link.id, 'failed']]),
      artifacts: s.artifacts,
      effSev: new Map(),
      changes: [{ ...r1Change(s), artifactId: s.id.R4, reasons: [{ rule: 'WORD_ADDED', after: 'fully' }] }],
      reviewers: [],
    });
    expect(entry.risk).toBeUndefined();
    expect(entry.reason).toBe('The latest run failed.');
  });
});

describe('impact record risk line', () => {
  function record(change: Change, reasons: RuleHit[]) {
    const s = loadSeed();
    const states = statesOf(s, seedEvidence(s), [change]);
    const effSev = effectiveSeverity(s.artifacts, s.links);
    return renderImpactRecord({
      change,
      reasons,
      artifacts: s.artifacts,
      cone: buildCone(change.artifactId, s.artifacts, s.links, states, effSev),
      readinessBefore: 95,
      readinessAfter: 70,
      plan: [],
      at: '2026-12-19T06:02:31Z',
    }).split('\n');
  }
  const classification = (lines: string[]) => lines.slice(lines.indexOf('Classification') + 1, lines.indexOf('Classification') + 3);

  it('names the first high-risk hit after the classification', () => {
    const s = loadSeed();
    expect(classification(record(r1Change(s), [{ rule: 'NUMBER', before: '30', after: '45' }]))).toEqual([
      'Semantic (NUMBER): only format changes and spelling fixes are editorial. Revision 1 → 2.',
      'Risk: high (number 30 → 45)',
    ]);
    const two = record(r1Change(s), [
      { rule: 'NUMBER', before: '20', after: '30' },
      { rule: 'NEGATION', after: 'not' },
    ]);
    expect(two).toContain('Risk: high (number 20 → 30 and 1 more)');
  });

  it('says words changed only for a low-ranked change, and nothing for an editorial one', () => {
    const s = loadSeed();
    expect(record(r1Change(s), [{ rule: 'WORD_CHANGED', before: 'sounds', after: 'is sounded' }])).toContain('Risk: low (words changed only; the links still need proof)');
    const editorial = record({ ...r1Change(s), classification: 'editorial', toRevision: 1 }, [{ rule: 'SPELLING', before: 'teh', after: 'the' }]);
    expect(editorial.some((l) => l.startsWith('Risk:'))).toBe(false);
  });

  it('gives the reason for a high rank that no hit names', () => {
    const s = loadSeed();
    const escalated = { ...r1Change(s), escalatedAt: '2026-12-19T07:00:00Z', escalatedBy: 'priya', escalationReason: 'Matters here.' };
    expect(record(escalated, [{ rule: 'SPELLING', before: 'adjustible', after: 'adjustable' }])).toContain('Risk: high (escalated by a person)');
    expect(record(r1Change(s), [{ rule: 'WORD_CHANGED' }])).toContain('Risk: high (text too large to compare)');
  });
});
