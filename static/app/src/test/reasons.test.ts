// Status: run locally
// Rule hits as text. The REWRITE hits are the ones the live development site recorded when Jira's
// "Improve description" turned VENT-9 into a Summary / Context / Acceptance criteria template.
import { describe, expect, it } from 'vitest';
import { clip, hitGroups, reasonsText, rewriteText, shortReasons } from '../format';

const ADDED =
  'context no additional background information was provided acceptance criteria the apnoea alarm shall be audible the apnoea alarm shall be visual other information n a';
const REWRITE = [
  { rule: 'WORD_ADDED', after: 'summary' },
  { rule: 'MODAL', after: ADDED },
  { rule: 'NEGATION', after: ADDED },
  { rule: 'DIRECTION', after: ADDED },
];

describe('rule hits as text', () => {
  it('names each rule once and quotes a rewritten paragraph once, clipped', () => {
    expect(reasonsText(REWRITE)).toBe(
      'word added summary, modal verb, negation, direction word added: context no additional background information was …',
    );
  });

  it('keeps hits with different values apart', () => {
    expect(
      hitGroups([
        { rule: 'NUMBER', before: '20', after: '30' },
        { rule: 'UNIT', before: 'ms', after: 's' },
      ]),
    ).toEqual([
      { words: 'number', values: '20 → 30' },
      { words: 'unit', values: 'ms → s' },
    ]);
  });

  it('does not merge hits that carry no values', () => {
    expect(reasonsText([{ rule: 'MODAL' }, { rule: 'NEGATION' }])).toBe('modal verb, negation');
  });

  it('leaves six words or fewer alone', () => {
    expect(clip('one two three four five six')).toBe('one two three four five six');
    expect(clip('one two three four five six seven')).toBe('one two three four five six …');
  });

  it('says what a word removal took out without saying removed twice', () => {
    expect(reasonsText([{ rule: 'WORD_REMOVED', before: 'not' }])).toBe('word removed not');
  });

  it('counts a long rewrite instead of quoting it, and leaves a short change as it is', () => {
    expect(rewriteText(REWRITE)).toBe('rewritten in 2 places (word added, modal verb, negation, direction word)');
    expect(shortReasons(REWRITE)).toBe(rewriteText(REWRITE));
    const number = [{ rule: 'NUMBER', before: '20', after: '30' }];
    expect(rewriteText(number)).toBeUndefined();
    expect(shortReasons(number)).toBe('number 20 → 30');
  });
});
