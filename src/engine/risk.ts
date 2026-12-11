// Status: run locally
// Change risk: which semantic changes to check first. Derived from the stored rule hits alone, so changes
// recorded before the rank existed are ranked too. Every semantic change still makes its links suspect;
// the rank only orders the work.
import type { ChangeRisk, Classification, RuleHit } from './types';

/** Hits that say only words moved. Like classify, a whitelist: any other hit, or none, is high risk. */
const REWORDING = new Set(['WORD_ADDED', 'WORD_REMOVED', 'WORD_CHANGED']);
// A WORD_CHANGED hit with no before and no after: the text was too large to diff, so nothing shows it is wording only.
const wordsOnly = (h: RuleHit) => REWORDING.has(h.rule) && (h.before !== undefined || h.after !== undefined);

/** 'high' or 'low' for a semantic change, undefined for an editorial one. A person's escalation is high. */
export function changeRisk(classification: Classification, reasons: RuleHit[], escalated = false): ChangeRisk | undefined {
  if (classification !== 'semantic') return undefined;
  return !escalated && reasons.length > 0 && reasons.every(wordsOnly) ? 'low' : 'high';
}

const WORDS: Record<string, string> = {
  NUMBER: 'number',
  NUMBER_WORD: 'number word',
  UNIT: 'unit',
  COMPARATOR: 'comparator',
  MODAL: 'modal verb',
  NEGATION: 'negation',
  LOGIC: 'logic word',
  DIRECTION: 'direction word',
  PROTECTED_TERM: 'protected term',
};
const clip = (text: string) => (text.split(' ').length > 6 ? `${text.split(' ').slice(0, 6).join(' ')} …` : text);
const values = (h: RuleHit) =>
  h.before !== undefined && h.after !== undefined
    ? ` ${clip(h.before)} → ${clip(h.after)}`
    : h.after !== undefined
      ? ` added: ${clip(h.after)}`
      : h.before !== undefined
        ? ` removed: ${clip(h.before)}`
        : '';

/** One rule hit in plain words: "number 20 → 10", "word changed record → store". */
export const hitText = (h: RuleHit) => `${WORDS[h.rule] ?? h.rule.toLowerCase().replace(/_/g, ' ')}${values(h)}`;

/** "high (number 20 → 30)", "low (words changed only)", or undefined for an editorial change. */
export function riskText(classification: Classification, reasons: RuleHit[], escalated = false): string | undefined {
  const risk = changeRisk(classification, reasons, escalated);
  // Low is a sort order, not a safety verdict: the change is still semantic and its links still need proof.
  if (risk !== 'high') return risk && 'low (words changed only; the links still need proof)';
  if (escalated) return 'high (escalated by a person)';
  const hits = reasons.filter((h) => !REWORDING.has(h.rule));
  if (!hits.length) return reasons.length ? 'high (text too large to compare)' : 'high (no rule hits recorded)';
  return `high (${hitText(hits[0])}${hits.length > 1 ? ` and ${hits.length - 1} more` : ''})`;
}
