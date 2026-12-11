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

  // A typo of a real word is SPELLING at any length; two real words are a change of meaning;
  // two words the English list does not know (drug names, jargon, codes) are a change of meaning too.
  it.each([
    ['raise teh alarm', 'raise the alarm', 'editorial', 'SPELLING'],
    ['raise the alarn', 'raise the alarm', 'editorial', 'SPELLING'],
    ['recieve the reading', 'receive the reading', 'editorial', 'SPELLING'],
    ['The clinician may prescribe a bolus.', 'The clinician may proscribe a bolus.', 'semantic', 'WORD_CHANGED'],
    ['select the mode form the menu', 'select the mode from the menu', 'semantic', 'WORD_CHANGED'],
    // "raise" is an alarm action verb (round 7), so even its grammar fix ranks high; it was semantic before too.
    ['The sensor raise an alarm.', 'The sensor raises an alarm.', 'semantic', 'DIRECTION'],
    ['raise the alarm', 'raise the alarms', 'semantic', 'WORD_CHANGED'],
    ['alarm within 20 s', 'alarm within 30 s', 'semantic', 'NUMBER'],
    ['It shall alarm.', 'It should alarm.', 'semantic', 'MODAL'],
    ['send the pneumod frame', 'send the pneumad frame', 'semantic', 'WORD_CHANGED'],
    ['Do not give Celebrex.', 'Do not give Cerebrex.', 'semantic', 'WORD_CHANGED'],
    ['send the vxq frame', 'send the vxr frame', 'semantic', 'WORD_CHANGED'],
    ['The pump is online.', 'The pump is inline.', 'semantic', 'WORD_CHANGED'],
    ['Open the app.', 'Open the apt.', 'semantic', 'WORD_CHANGED'],
    ['Show a timout.', 'Show a timeout.', 'editorial', 'SPELLING'],
  ])('%s → %s: %s (%s)', (before, after, classification, rule) => {
    const r = classify(before, after);
    expect(r.classification).toBe(classification);
    expect(r.reasons.map((h) => h.rule)).toEqual([rule]);
  });

  it.each([
    ['alarm within 20 s', 'alarm within 20 seconds'],
    ['alarm within 20 sec', 'alarm within 20 s'],
    ['give 5 milligrams', 'give 5 mg'],
    ['a 500 ml bag', 'a 500 millilitres bag'],
    ['within 10 %', 'within 10 percent'],
  ])('a unit written another way after a number is a format change: %s → %s', (before, after) => {
    expect(classify(before, after)).toEqual({ classification: 'editorial', reasons: [{ rule: 'FORMAT_ONLY' }] });
  });

  it('a unit word not after a number, a changed unit, or an added article is still semantic', () => {
    expect(classify('alarm within 20 s', 'alarm within 20 min').classification).toBe('semantic');
    expect(classify('alarm within 20 seconds', 'alarm within 20 minutes').classification).toBe('semantic');
    expect(classify('the seconds count', 'the s count').classification).toBe('semantic');
    expect(classify('shows pressure', 'shows the pressure').classification).toBe('semantic');
  });

  it('a typo needs 2 or more letters on both sides', () => {
    expect(classify('press x to start', 'press xy to start').reasons[0]?.rule).toBe('WORD_CHANGED');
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
  it('a one- or two-letter unit counts as UNIT only after a number; a longer or symbol unit counts anywhere', () => {
    // "a" is ampere after a number, an article elsewhere: vector 19 must not report "UNIT a → an".
    expect(classify('raise a high-priority alarm', 'raise an alarm').reasons.map((h) => h.rule)).toEqual(['DIRECTION']);
    expect(classify('Measured in dB(A).', 'Measured in dB.')).toEqual({
      classification: 'semantic',
      reasons: [{ rule: 'UNIT', before: 'db(a)', after: 'db' }],
    });
    // Swapping one pressure unit for another, with no number beside it, is a unit change (judges' probe, round 6).
    expect(classify('Pressure shown in cmH2O.', 'Pressure shown in mmHg.').reasons.map((h) => h.rule)).toEqual(['UNIT']);
    expect(classify('Measured in mm.', 'Measured in cm.').reasons.map((h) => h.rule)).toEqual(['WORD_CHANGED']);
  });

  it('ordinal, timing and loudness words are direction words', () => {
    expect(classify('Alarm after the last detected breath.', 'Alarm after the first detected breath.').reasons.map((h) => h.rule)).toEqual(['DIRECTION']);
    expect(classify('The alarm shall be loud.', 'The alarm shall be quiet.').reasons.map((h) => h.rule)).toEqual(['DIRECTION']);
  });

  it('alarm action verbs and un-, non-, dis- negations rank high (judges probe, round 7)', () => {
    const rules = (a: string, b: string) => classify(a, b).reasons.map((h) => h.rule);
    expect(rules('The ventilator shall raise an alarm.', 'The ventilator shall silence an alarm.')).toEqual(['DIRECTION']);
    expect(rules('Alarm on a detected leak.', 'Alarm on an undetected leak.')).toEqual(['NEGATION']);
    expect(rules('Use a compliant valve.', 'Use a noncompliant valve.')).toEqual(['NEGATION']);
    // Near miss: a word that merely starts with "un" is not a negation of another.
    expect(rules('Show the unit.', 'Show the uniform.')).toEqual(['WORD_CHANGED']);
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
  it('turn a would-be spelling fix into a semantic PROTECTED_TERM hit', () => {
    expect(classify('Connect the Pulsr sensor.', 'Connect the Pulse sensor.').classification).toBe('editorial');
    const r = classify('Connect the Pulsr sensor.', 'Connect the Pulse sensor.', { protectedTerms: ['Pulsr'] });
    expect(r).toEqual({
      classification: 'semantic',
      reasons: [{ rule: 'PROTECTED_TERM', before: 'pulsr', after: 'pulse' }],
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
    // 2,001 separate spelling fixes in 16,008 characters: editorial by the rules, but the table
    // would need 4,002² cells. Below the bound the same pattern stays editorial.
    const before = 'alarn x '.repeat(2001);
    const after = 'alarm x '.repeat(2001);
    expect(before.length).toBeLessThan(MAX_DIFF_CHARS);
    expect(classify(before, after)).toEqual({ classification: 'semantic', reasons: [{ rule: 'WORD_CHANGED' }] });
    expect(classify('alarn x '.repeat(50), 'alarm x '.repeat(50)).classification).toBe('editorial');
  });
});

describe('a space that carried meaning', () => {
  it('reads "in" or "a" joined to the next word as a change, and other joins as format', () => {
    expect(classify('The value is in valid range.', 'The value is invalid range.')).toEqual({
      classification: 'semantic',
      reasons: [{ rule: 'WORD_CHANGED', before: 'in valid', after: 'invalid' }],
    });
    expect(classify('The alarm is inactive.', 'The alarm is in active.').classification).toBe('semantic');
    expect(classify('a typical breath', 'atypical breath').classification).toBe('semantic');
    expect(classify('log in screen', 'login screen')).toEqual({ classification: 'editorial', reasons: [{ rule: 'FORMAT_ONLY' }] });
    expect(classify('non critical alarm', 'noncritical alarm')).toEqual({ classification: 'editorial', reasons: [{ rule: 'FORMAT_ONLY' }] });
  });
});
