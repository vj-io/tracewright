// Status: run locally
// Engine spec section 4: change classification. A whitelist: an edit is editorial only when
// every difference is a format change or a spelling fix (a typo, see isSpellingPair); anything
// else is semantic.
import { normalizeText } from './normalize';
import type { Classification, RuleHit } from './types';
import WORDS from './words.json';

/** Content longer than this is classified semantic without a diff (spec 12). */
export const MAX_DIFF_CHARS = 20000;
/** Largest diff table, in cells, after the common prefix and suffix are trimmed; beyond it, semantic. */
export const MAX_DIFF_CELLS = 4_000_000;

// Spec 4.1. Alternatives are tried in order at each position: db(a) and °c before words, and a
// minus sign belongs to a number only when it does not join two words ("VX-200", "5-10").
const TOKEN_RE =
  /db\(a\)|°c(?![\p{L}\p{N}])|(?:(?<![\p{L}\p{N}])[-−])?(?:\d+(?:\.\d+)?|\.\d+)|[\p{L}\p{N}]+|[≤≥<>=±%]/gu;
const NUMBER_RE = /^-?(?:\d+(?:\.\d+)?|\.\d+)$/;

const words = (list: string) => new Set(list.split(' ').map((w) => w.normalize('NFKC')));

// Spec 4.2, in the order rule hits are reported.
const CLASSES = [
  ['NUMBER_WORD', words('zero one two three four five six seven eight nine ten eleven twelve twenty thirty forty fifty hundred thousand once twice half double single')],
  ['UNIT', words('s ms min h hz khz v mv a ma w pa kpa bar mbar cmh2o mmhg l ml bpm db db(a) °c mm cm m kg g mg µg u iu n j %')],
  ['COMPARATOR', words('≤ ≥ < > = within least most more less fewer greater exceed exceeds below above under over between maximum minimum max min before after than')],
  ['MODAL', words('shall must should may will can might')],
  ['NEGATION', words('not no never none without neither nor cannot')],
  ['LOGIC', words('and or if unless only except all any each every when while until')],
  ['DIRECTION', words('high low open opens close closes closed on off enable enabled disable disabled increase decrease start stop upper lower audible visual pass fail true false first last initial final next previous early late earlier later earliest latest loud quiet louder quieter faster slower raise raises raised silence silences silenced mute mutes muted suppress suppresses suppressed inhibit inhibits inhibited trigger triggers triggered activate activates activated deactivate deactivates deactivated')],
] as const;

const isNumber = (token: string | undefined) => token !== undefined && NUMBER_RE.test(token);

// A unit written out or abbreviated another way, right after a number, reads as its short form, so "20 seconds"
// and "20 s" are the same tokens (a format change). Only units: "the" or "a" before a noun is not normalised.
const UNIT_ALIASES: Record<string, string> = Object.fromEntries(
  (
    [
      ['s', 'second seconds sec secs'],
      ['ms', 'millisecond milliseconds msec msecs'],
      ['min', 'minute minutes mins'],
      ['h', 'hour hours hr hrs'],
      ['hz', 'hertz'],
      ['khz', 'kilohertz'],
      ['v', 'volt volts'],
      ['mv', 'millivolt millivolts'],
      ['a', 'amp amps ampere amperes'],
      ['ma', 'milliamp milliamps milliampere milliamperes'],
      ['w', 'watt watts'],
      ['pa', 'pascal pascals'],
      ['kpa', 'kilopascal kilopascals'],
      ['l', 'litre litres liter liters'],
      ['ml', 'millilitre millilitres milliliter milliliters'],
      ['mm', 'millimetre millimetres millimeter millimeters'],
      ['cm', 'centimetre centimetres centimeter centimeters'],
      ['m', 'metre metres meter meters'],
      ['kg', 'kilogram kilograms'],
      ['g', 'gram grams'],
      ['mg', 'milligram milligrams'],
      ['µg', 'microgram micrograms mcg'],
      ['db', 'decibel decibels'],
      ['j', 'joule joules'],
      ['n', 'newton newtons'],
      ['%', 'percent'],
    ] as const
  ).flatMap(([unit, names]) => names.split(' ').map((n) => [n, unit.normalize('NFKC')])),
);

/** Lower-cased tokens: numbers, words and protected symbols (spec 4.1); a unit after a number in its short form. */
export function tokenize(text: string): string[] {
  const lower = normalizeText(text).toLowerCase();
  const tokens = Array.from(lower.matchAll(TOKEN_RE), (m) => m[0].replace('−', '-'));
  return tokens.map((t, i) => (Object.hasOwn(UNIT_ALIASES, t) && isNumber(tokens[i - 1]) ? UNIT_ALIASES[t] : t));
}

// Protected classes of tokens[i]. A one- or two-letter unit counts only right after a number, so the
// article "a" or the word "m" in prose is not reported as a unit (it stays semantic anyway). A longer
// or symbol unit (cmh2o, mmhg, bpm, °c) counts anywhere, so swapping one unit for another ranks high.
function classesAt(tokens: string[], i: number): string[] {
  const token = tokens[i];
  const hits: string[] = isNumber(token) ? ['NUMBER'] : [];
  for (const [rule, set] of CLASSES) {
    if (!set.has(token)) continue;
    if (rule === 'UNIT' && /^[a-z]{1,2}$/.test(token) && !isNumber(tokens[i - 1])) continue;
    hits.push(rule);
  }
  return hits;
}

type Op = { before: string[]; after: string[]; beforeAt: number; afterAt: number };

// Longest-common-subsequence diff, with the common prefix and suffix trimmed first because
// most edits touch a few words. Consecutive unmatched tokens form one operation.
// Null when the table would pass MAX_DIFF_CELLS.
function diff(a: string[], b: string[]): Op[] | null {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const n = endA - start;
  const m = endB - start;
  // ponytail: full (n+1)×(m+1) table, capped by MAX_DIFF_CELLS; Hirschberg if huge rewrites must be diffed.
  if ((n + 1) * (m + 1) > MAX_DIFF_CELLS) return null;
  const lcs = new Uint32Array((n + 1) * (m + 1));
  const at = (i: number, j: number) => i * (m + 1) + j;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[at(i, j)] =
        a[start + i] === b[start + j] ? lcs[at(i + 1, j + 1)] + 1 : Math.max(lcs[at(i + 1, j)], lcs[at(i, j + 1)]);
    }
  }
  const ops: Op[] = [];
  let open: Op | null = null;
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[start + i] === b[start + j]) {
      open = null;
      i++;
      j++;
      continue;
    }
    if (!open) {
      open = { before: [], after: [], beforeAt: start + i, afterAt: start + j };
      ops.push(open);
    }
    if (j >= m || (i < n && lcs[at(i + 1, j)] >= lcs[at(i, j + 1)])) {
      open.before.push(a[start + i]);
      i++;
    } else {
      open.after.push(b[start + j]);
      j++;
    }
  }
  return ops;
}

// Optimal string alignment distance: Levenshtein plus adjacent transposition.
function editDistance(x: string, y: string): number {
  const s = [...x];
  const t = [...y];
  const d = Array.from({ length: s.length + 1 }, (_, i) => Array.from({ length: t.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= s.length; i++) {
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[s.length][t.length];
}

// English words with their inflections, from scripts/word-list.mjs. The set is built on first use.
// The list comes from a 1934 dictionary, so modern and device words are added by hand: without them
// "online" -> "inline" or "app" -> "apt" would read as a typo.
const MODERN =
  'online offline inline firmware login logins logon logout email emails website websites timeout timeouts ' +
  'setpoint setpoints checksum checksums bootloader failover failsafe workflow workflows username usernames ' +
  'dataset datasets database databases backend frontend touchscreen touchscreens wifi bluetooth usb app apps ' +
  'download downloads downloaded upload uploads uploaded reboot reboots rebooted debug debugged config configs ' +
  'runtime runtimes startup startups standby screensaver keypad keypads encoder encoders microcontroller ' +
  'microcontrollers oximeter oximeters oximetry capnography capnogram hypoxic hypoxia hypoxemia hypoxaemia ' +
  'hypercapnia hypercapnic defibrillator defibrillators defibrillation cybersecurity encrypt encrypts encrypted ' +
  'decrypt decrypts decrypted timestamp timestamps metadata api apis bitrate rechargeable backlight backlit ' +
  'touchpad ecg ekg eeg mri ct ui gui url urls http https json xml csv pdf sql ota cpu gpu ram rom eeprom spo ' +
  'bpm mmhg peep fio';
let english: Set<string> | undefined;
const isWord = (word: string) => (english ??= new Set(`${WORDS} ${MODERN}`.split(' '))).has(word);

const ALPHA_RE = /^\p{L}+$/u;
// One word swapped for another one edit away. A real word and a non-word is a typo ("teh" → "the"),
// at any length of 2 or more letters. Two real words are a change of meaning ("prescribe" →
// "proscribe", "alarm" → "alarms"). So are two words the list does not know: drug names, codes and
// jargon ("Celebrex" → "Cerebrex" names a different drug).
function isSpellingPair(x: string, y: string): boolean {
  if (!ALPHA_RE.test(x) || !ALPHA_RE.test(y) || editDistance(x, y) !== 1) return false;
  return Number(isWord(x)) + Number(isWord(y)) === 1 && Math.min([...x].length, [...y].length) >= 2;
}

function hit(rule: string, op: Op): RuleHit {
  const h: RuleHit = { rule };
  if (op.before.length) h.before = op.before.join(' ');
  if (op.after.length) h.after = op.after.join(' ');
  return h;
}

// Protected rules in the order they are reported; a project's protected term (bonus B3) comes last.
const PROTECTED_RULES = ['NUMBER', ...CLASSES.map(([r]) => r), 'PROTECTED_TERM'];

// A word and its negated form, "detected" and "undetected": the negation is in the prefix, not a separate word.
const NEGATED = /^(?:un|non-?|dis)(.{3,})$/;
const negates = (x: string, y: string) => NEGATED.exec(x)?.[1] === y || NEGATED.exec(y)?.[1] === x;

// Rule hits for one operation (spec 4.3 steps 3 to 6).
function opHits(op: Op, a: string[], b: string[], terms: Set<string>): RuleHit[] {
  const rules = new Set<string>();
  op.before.forEach((_, k) => classesAt(a, op.beforeAt + k).forEach((r) => rules.add(r)));
  op.after.forEach((_, k) => classesAt(b, op.afterAt + k).forEach((r) => rules.add(r)));
  if (op.before.some((x) => op.after.some((y) => negates(x, y)))) rules.add('NEGATION');
  // A term added, removed or changed is its own hit, so the risk rank can see it from the stored reasons.
  if ([...op.before, ...op.after].some((t) => terms.has(t))) rules.add('PROTECTED_TERM');
  if (rules.size) return PROTECTED_RULES.filter((r) => rules.has(r)).map((r) => hit(r, op));
  if (!op.before.length) return [hit('WORD_ADDED', op)];
  if (!op.after.length) return [hit('WORD_REMOVED', op)];
  const [x, y] = [op.before[0], op.after[0]];
  const oneForOne = op.before.length === 1 && op.after.length === 1;
  if (oneForOne && isSpellingPair(x, y)) return [hit('SPELLING', op)];
  return [hit('WORD_CHANGED', op)];
}

// Tokens that carry meaning: protected classes and project terms. Used so that removing a
// space ("not able" → "notable") is never read as a format change.
const protectedTokens = (tokens: string[], terms: Set<string>) =>
  tokens.filter((t, i) => terms.has(t) || classesAt(tokens, i).length > 0);

const sameList = (x: string[], y: string[]) => x.length === y.length && x.every((t, i) => t === y[i]);

// "in valid" → "invalid", "a typical" → "atypical": joined to the next word, "in" and "a" become a
// negating prefix, so that space carried meaning. Checked both ways, for a split as well as a join.
const NEGATING_PARTS = new Set(['a', 'in']);
const negatingJoin = (split: string[], joined: string[]) => {
  const words = new Set(joined);
  return split.some((t, i) => NEGATING_PARTS.has(t) && i + 1 < split.length && words.has(t + split[i + 1]));
};

// Too large to diff within the bounds: semantic, conservatively, with no before and after.
const wholeTextChanged = (): { classification: Classification; reasons: RuleHit[] } => ({
  classification: 'semantic',
  reasons: [{ rule: 'WORD_CHANGED' }],
});

/** Classify an edit from content before to content after (spec 4.3); `protectedTerms` is bonus B3. */
export function classify(
  before: string,
  after: string,
  opts: { protectedTerms?: string[] } = {},
): { classification: Classification; reasons: RuleHit[] } {
  if (normalizeText(before) === normalizeText(after)) return { classification: 'editorial', reasons: [] };
  if (before.length > MAX_DIFF_CHARS || after.length > MAX_DIFF_CHARS) return wholeTextChanged();
  const terms = new Set((opts.protectedTerms ?? []).flatMap(tokenize));
  const a = tokenize(before);
  const b = tokenize(after);
  const formatOnly =
    sameList(a, b) ||
    (a.join('') === b.join('') &&
      sameList(protectedTokens(a, terms), protectedTokens(b, terms)) &&
      !negatingJoin(a, b) &&
      !negatingJoin(b, a));
  if (formatOnly) return { classification: 'editorial', reasons: [{ rule: 'FORMAT_ONLY' }] };

  const ops = diff(a, b);
  if (!ops) return wholeTextChanged();
  const hits = ops.flatMap((op) => opHits(op, a, b, terms));
  const semantic = hits.filter((h) => h.rule !== 'SPELLING');
  return semantic.length ? { classification: 'semantic', reasons: semantic } : { classification: 'editorial', reasons: hits };
}
