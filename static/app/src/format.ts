// Status: run locally
// Pure text helpers shared by every view. No React, no bridge, so they are cheap to test.
import type { ArtifactRef, Kind, LinkState, LinkView, RuleHit, Severity } from '@shared/types';

export const KIND_LABEL: Record<Kind, string> = {
  hazard: 'Hazard',
  control: 'Risk control',
  requirement: 'Requirement',
  test: 'Test',
};

export const STATE_LABEL: Record<LinkState, string> = {
  proven: 'Proven',
  suspect: 'Suspect',
  failed: 'Failed',
  unproven: 'Unproven',
};

// Classifier rule ids (names.json classifierRules) in the words a reader expects.
const RULE_WORDS: Record<string, string> = {
  FORMAT_ONLY: 'formatting only',
  SPELLING: 'spelling',
  NUMBER: 'number',
  NUMBER_WORD: 'number word',
  UNIT: 'unit',
  COMPARATOR: 'comparator',
  MODAL: 'modal verb',
  NEGATION: 'negation',
  LOGIC: 'logic word',
  DIRECTION: 'direction word',
  WORD_ADDED: 'word added',
  WORD_REMOVED: 'word removed',
  WORD_CHANGED: 'word changed',
  PROTECTED_TERM: 'protected term',
};

export function ruleWord(rule: string): string {
  return RULE_WORDS[rule] ?? rule.toLowerCase().replace(/_/g, ' ');
}

/** The first six words of a value. A rewritten paragraph would fill the banner; the export keeps the full text. */
export function clip(value: string, words = 6): string {
  const w = value.split(' ');
  return w.length > words ? `${w.slice(0, words).join(' ')} …` : value;
}

/** "20 → 30", "added: alarm", "alarm" for a word added, or '' when the hit carries no values. */
export function ruleValues(hit: RuleHit): string {
  if (hit.before !== undefined && hit.after !== undefined) return `${clip(hit.before)} → ${clip(hit.after)}`;
  if (hit.after !== undefined) return hit.rule === 'WORD_ADDED' ? clip(hit.after) : `added: ${clip(hit.after)}`;
  if (hit.before !== undefined) return hit.rule === 'WORD_REMOVED' ? clip(hit.before) : `removed: ${clip(hit.before)}`;
  return '';
}

/** Consecutive hits on the same text share it: "modal verb, negation" + "added: no alarm …". */
export function hitGroups(hits: RuleHit[]): { words: string; values: string }[] {
  const groups: { words: string; values: string }[] = [];
  for (const h of hits) {
    const values = ruleValues(h);
    const last = groups[groups.length - 1];
    if (last && values && last.values === values) last.words += `, ${ruleWord(h.rule)}`;
    else groups.push({ words: ruleWord(h.rule), values });
  }
  return groups;
}

/** "number 20 → 30, unit ms → s" */
export function reasonsText(hits: RuleHit[]): string {
  if (hits.length === 0) return 'no rule hits recorded';
  return hitGroups(hits).map((g) => [g.words, g.values].filter(Boolean).join(' ')).join(', ');
}

/** Above this length the reasons read as a run of clipped quotes; a rewrite is counted instead. */
export const MAX_REASONS_CHARS = 90;

/** "rewritten in 2 places (word added ×2, modal verb, negation)" for a long rewrite, else undefined. */
export function rewriteText(hits: RuleHit[]): string | undefined {
  if (reasonsText(hits).length <= MAX_REASONS_CHARS) return undefined;
  const counts = new Map<string, number>();
  for (const h of hits) counts.set(ruleWord(h.rule), (counts.get(ruleWord(h.rule)) ?? 0) + 1);
  const places = hitGroups(hits).length;
  const what = [...counts].map(([w, n]) => (n > 1 ? `${w} ×${n}` : w)).join(', ');
  return `rewritten in ${places === 1 ? 'one place' : `${places} places`} (${what})`;
}

/** The reasons for a one-line status: the counted form for a long rewrite. */
export const shortReasons = (hits: RuleHit[]) => rewriteText(hits) ?? reasonsText(hits);

export function refLabel(ref: ArtifactRef): string {
  return ref.redacted ? 'Hidden item' : ref.issueKey;
}

export function linkLabel(link: Pick<LinkView, 'from' | 'type' | 'to'>): string {
  return `${refLabel(link.from)} ${link.type} ${refLabel(link.to)}`;
}

/** The higher effective severity of the visible ends; 1 when both ends are hidden. */
export function linkSeverity(link: Pick<LinkView, 'from' | 'to'>): Severity {
  const sevs = [link.from, link.to].flatMap((r) => (r.redacted ? [] : [r.effSeverity]));
  return (sevs.length ? Math.max(...sevs) : 1) as Severity;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Relative time in plain words. Clock skew into the future reads as "just now". */
export function relTime(iso: string, now: number): string {
  const s = Math.round((now - Date.parse(iso)) / 1000);
  if (Number.isNaN(s)) return 'unknown time';
  if (s < 5) return 'just now';
  if (s < 60) return `${s} s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${plural(m, 'minute')} ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${plural(h, 'hour')} ago`;
  return `${plural(Math.floor(h / 24), 'day')} ago`;
}

export function exactTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
}

/** Rough text width for SVG labels, which cannot wrap or measure themselves before paint. */
export function truncate(text: string, maxPx: number, pxPerChar = 6.2): string {
  const max = Math.max(4, Math.floor(maxPx / pxPerChar));
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** Shortens from the middle, so two titles that start alike still end differently. */
export function middleEllipsis(text: string, maxPx: number, pxPerChar = 5.8): string {
  const max = Math.max(5, Math.floor(maxPx / pxPerChar));
  if (text.length <= max) return text;
  const tail = Math.floor((max - 1) / 2);
  return `${text.slice(0, max - 1 - tail).trimEnd()}…${text.slice(text.length - tail).trimStart()}`;
}

/** Up to two lines: words fill the first line; whatever remains is shortened from the middle. */
export function wrapTitle(text: string, maxPx: number, pxPerChar = 5.8, maxLines = 2): string[] {
  const max = Math.max(5, Math.floor(maxPx / pxPerChar));
  if (text.length <= max) return [text];
  const words = text.split(/\s+/);
  const lines: string[] = [];
  while (words.length && lines.length < maxLines - 1) {
    let line = '';
    while (words.length && `${line} ${words[0]}`.trim().length <= max) line = `${line} ${words.shift()}`.trim();
    if (!line) break;
    lines.push(line);
  }
  return words.length ? [...lines, middleEllipsis(words.join(' '), maxPx, pxPerChar)] : lines;
}
