// Status: run locally
// Engine spec section 4: change classification. Vectors live in test/fixtures/classifier-vectors.json.
import { describe, expect, it } from 'vitest';
import { classify, MAX_DIFF_CELLS, MAX_DIFF_CHARS, tokenize } from '../../src/engine/classify';
import { normalizeText } from '../../src/engine/normalize';
import fixture from '../fixtures/classifier-vectors.json';

type Vector = { id: string; before: string; after: string; expected: string; rule: string | null };
const vectors = fixture.vectors as Vector[];

describe('spec 4.5 vectors', () => {
  it('has the 24 vectors and L1', () => {
    expect(vectors.map((v) => v.id)).toEqual([...Array.from({ length: 24 }, (_, i) => String(i + 1)), 'L1']);
  });

  for (const v of vectors) {
    it(`vector ${v.id}: ${v.expected}${v.rule ? ` (${v.rule})` : ''}`, () => {
      const result = classify(v.before, v.after);
      if (v.expected === 'none') {
        expect(normalizeText(v.before)).toBe(normalizeText(v.after));
        expect(result).toEqual({ classification: 'editorial', reasons: [] });
        return;
      }
      expect(result.classification).toBe(v.expected);
      expect(result.reasons[0]?.rule).toBe(v.rule);
    });
  }
});

describe('tokens (spec 4.1)', () => {
  it('lower-cases, splits a unit glued to a number, splits hyphens, keeps db(a) and cmh2o whole', () => {
    expect(tokenize('Within 20s, High-priority 45 dB(A) at 40 cmH2O ≤ 5.0 %')).toEqual([
      'within', '20', 's', 'high', 'priority', '45', 'db(a)', 'at', '40', 'cmh2o', '≤', '5.0', '%',
    ]);
  });

  it('keeps a leading minus as part of a number, but not a hyphen between word and number', () => {
    expect(tokenize('above -5 °C on VX-200')).toEqual(['above', '-5', '°c', 'on', 'vx', '200']);
  });
});

describe('rules (spec 4.3)', () => {
  it('reports the before and after of a hit', () => {
    expect(classify('alarm within 20 s', 'alarm within 30 s').reasons).toEqual([
      { rule: 'NUMBER', before: '20', after: '30' },
    ]);
  });

  it('lists every semantic hit in text order', () => {
    const r = classify('It shall alarm within 20 s.', 'It should alarm within 30 s.');
    expect(r.classification).toBe('semantic');
    expect(r.reasons.map((h) => h.rule)).toEqual(['MODAL', 'NUMBER']);
  });

  it('lists only semantic hits when a spelling fix comes with a semantic edit', () => {
    const r = classify('not adjustible below 45 dB(A)', 'not adjustable below 50 dB(A)');
    expect(r).toEqual({ classification: 'semantic', reasons: [{ rule: 'NUMBER', before: '45', after: '50' }] });
  });

  it('reports a spelling fix with its words', () => {
    expect(classify('adjustible', 'adjustable').reasons).toEqual([
      { rule: 'SPELLING', before: 'adjustible', after: 'adjustable' },
    ]);
  });

  it('counts a transposition as one edit (Damerau-Levenshtein)', () => {
    expect(classify('shall not be adjsutable', 'shall not be adjustable').classification).toBe('editorial');
  });

  it('needs both words to be at least 6 letters for SPELLING', () => {
    expect(classify('raise the alarm', 'raise the alarn').reasons[0]?.rule).toBe('WORD_CHANGED');
  });

  it('needs both words to be alphabetic for SPELLING', () => {
    expect(classify('read sensor1 first', 'read sensor2 first').reasons[0]?.rule).toBe('WORD_CHANGED');
  });

  it('an inserted protected word reports its class (after side only)', () => {
    expect(classify('The valve shall open.', 'The valve shall not open.').reasons).toEqual([{ rule: 'NEGATION', after: 'not' }]);
  });

  it('reports every class an operation touches, in class order (vector 14)', () => {
    expect(classify('within 5 s', 'within five s').reasons).toEqual([
      { rule: 'NUMBER', before: '5', after: 'five' },
      { rule: 'NUMBER_WORD', before: '5', after: 'five' },
    ]);
  });

  it('a delete of other words is WORD_REMOVED', () => {
    const r = classify('The ventilator shall immediately raise an alarm.', 'The ventilator shall raise an alarm.');
    expect(r.reasons).toEqual([{ rule: 'WORD_REMOVED', before: 'immediately' }]);
  });

  it('a glued unit and a spaced unit are the same text (FORMAT_ONLY)', () => {
    expect(classify('within 20s', 'within 20 s').reasons).toEqual([{ rule: 'FORMAT_ONLY' }]);
  });

  it('a hyphen and a space are the same text (FORMAT_ONLY)', () => {
    expect(classify('a high-priority alarm', 'a high priority alarm').classification).toBe('editorial');
  });

  it('identical text after normalisation is no change: editorial with no reasons', () => {
    expect(classify('Same text.', 'Same  text.')).toEqual({ classification: 'editorial', reasons: [] });
  });
});

describe('conservative choices beyond the spec (rule 11: when unsure, semantic)', () => {
  it('a unit word counts as UNIT only after a number; elsewhere a change is still semantic', () => {
    // "a" is ampere after a number, an article elsewhere: vector 19 must not report "UNIT a → an".
    expect(classify('raise a high-priority alarm', 'raise an alarm').reasons.map((h) => h.rule)).toEqual(['DIRECTION']);
    expect(classify('Measured in dB(A).', 'Measured in dB.')).toEqual({
      classification: 'semantic',
      reasons: [{ rule: 'WORD_CHANGED', before: 'db(a)', after: 'db' }],
    });
  });

  it('removing a space is FORMAT_ONLY only if no protected token appears or disappears', () => {
    const r = classify('The alarm is not able to be silenced.', 'The alarm is notable to be silenced.');
    expect(r.classification).toBe('semantic');
    expect(r.reasons[0]?.rule).toBe('NEGATION');
  });

  it('a dropped minus sign is a number change', () => {
    expect(classify('Operate above -5 °C.', 'Operate above 5 °C.').reasons[0]).toEqual({
      rule: 'NUMBER',
      before: '-5',
      after: '5',
    });
  });

  it('the literal reading of vector 22 is semantic too ("one" is a number word)', () => {
    const r = classify('One sentence', 'A different sentence');
    expect(r.classification).toBe('semantic');
    expect(r.reasons[0]?.rule).toBe('NUMBER_WORD');
  });
});

describe('project protected terms (bonus B3)', () => {
  it('turn the L1 spelling fix into a semantic WORD_CHANGED', () => {
    const r = classify('The clinician may prescribe a bolus.', 'The clinician may proscribe a bolus.', {
      protectedTerms: ['Prescribe'],
    });
    expect(r).toEqual({
      classification: 'semantic',
      reasons: [{ rule: 'WORD_CHANGED', before: 'prescribe', after: 'proscribe' }],
    });
  });

  it('leave unrelated spelling fixes editorial', () => {
    expect(classify('adjustible', 'adjustable', { protectedTerms: ['prescribe'] }).classification).toBe('editorial');
  });
});

describe('bounds (spec 12)', () => {
  it(`content longer than ${MAX_DIFF_CHARS} characters is semantic without a diff`, () => {
    const long = 'word '.repeat(MAX_DIFF_CHARS / 5 + 1);
    expect(classify(long, `${long} typo`)).toEqual({ classification: 'semantic', reasons: [{ rule: 'WORD_CHANGED' }] });
    expect(MAX_DIFF_CHARS).toBe(20000);
  });

  it(`a diff table above ${MAX_DIFF_CELLS} cells is semantic without a diff (memory bound)`, () => {
    // 2,001 separate spelling fixes in 18,009 characters: editorial by the rules, but the table
    // would need 4,003² cells. Below the bound the same pattern stays editorial.
    const before = 'abcdef x '.repeat(2001);
    const after = 'abcdeg x '.repeat(2001);
    expect(before.length).toBeLessThan(MAX_DIFF_CHARS);
    expect(classify(before, after)).toEqual({ classification: 'semantic', reasons: [{ rule: 'WORD_CHANGED' }] });
    expect(classify('abcdef x '.repeat(50), 'abcdeg x '.repeat(50)).classification).toBe('editorial');
  });
});
