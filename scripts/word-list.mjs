// Status: run locally
// Builds src/engine/words.json: the English words the classifier uses to tell a typo from a
// change between two real words (engine spec 4.3, SPELLING). One JSON string, words separated
// by single spaces, lower case, sorted.
//
// Provenance and licence:
// - Headwords: /usr/share/dict/words on macOS (web2), Webster's Second New International
//   Dictionary (1934). Public domain: its copyright has lapsed (see /usr/share/dict/README).
// - Inflections and British spellings: made here by rules (-s, -es, -ies, -ed, -ing, -er, -est,
//   doubled final consonant, -ves, -ly; colour, normalise, analyse, centre, catalogue, licence,
//   haemoglobin, apnoea) and kept only when macOS NSSpellChecker accepts them in US or British
//   English (scripts/spellcheck.swift). The spell checker only answers yes or no; every word in
//   the output is a Webster's headword or a rule-made form of one, so the list carries the
//   headwords' public-domain status and no Apple word data. British forms matter: engine spec
//   vector 17 ("apnoea" to "apnea") must read as two real words.
// - Not byte-for-byte repeatable: two runs on one Mac (11 Dec 2026) differed by 9 nonsense forms
//   such as "toppyest", which the spell checker accepted in one run only. An extra word only
//   makes the classifier more cautious, so review a regenerated list by its diff.
//
// Needs macOS with the `swift` command. Usage: node scripts/word-list.mjs
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('..', import.meta.url).pathname;
const out = `${root}src/engine/words.json`;

const heads = new Set(
  readFileSync('/usr/share/dict/words', 'utf8')
    .split('\n')
    .map((w) => w.toLowerCase())
    .filter((w) => /^[a-z]+$/.test(w)),
);

/** Candidate inflections of one headword; over-generating is fine, the spell checker filters. */
function inflections(w) {
  const stem = w.slice(0, -1);
  const forms = [`${w}s`, `${w}ly`];
  if (/(s|x|z|ch|sh|o)$/.test(w)) forms.push(`${w}es`);
  if (/[^aeiou]y$/.test(w)) forms.push(`${stem}ies`, `${stem}ied`, `${stem}ier`, `${stem}iest`, `${stem}ily`);
  if (w.endsWith('e')) forms.push(`${w}d`, `${w}r`, `${w}st`, `${stem}ing`);
  else forms.push(`${w}ed`, `${w}ing`, `${w}er`, `${w}est`);
  if (w.endsWith('ie')) forms.push(`${w.slice(0, -2)}ying`);
  if (w.endsWith('le')) forms.push(`${stem}y`);
  if (/[^aeiou][aeiou][^aeiouwxy]$/.test(w)) {
    const last = w.at(-1);
    forms.push(`${w}${last}ed`, `${w}${last}ing`, `${w}${last}er`, `${w}${last}est`);
  }
  if (w.endsWith('f')) forms.push(`${stem}ves`);
  if (w.endsWith('fe')) forms.push(`${w.slice(0, -2)}ves`);
  return forms;
}

/** British spelling rules: pattern in the US headword, replacement. */
const BRITISH = [
  [/or$/, 'our'],
  [/iz(e|ation)$/, 'is$1'],
  [/yze$/, 'yse'],
  [/([^aeiou])er$/, '$1re'],
  [/og$/, 'ogue'],
  [/ense$/, 'ence'],
  [/^hem/, 'haem'],
  [/emia$/, 'aemia'],
  [/pnea$/, 'pnoea'],
  [/^esoph/, 'oesoph'],
  [/^ped/, 'paed'],
  [/^anesth/, 'anaesth'],
  [/^edem/, 'oedem'],
  [/^estr/, 'oestr'],
];
const spellings = (w) => [w, ...BRITISH.filter(([re]) => re.test(w)).map(([re, to]) => w.replace(re, to))];

const candidates = [...new Set([...heads].flatMap(spellings).flatMap((w) => [w, ...inflections(w)]))].filter((w) => !heads.has(w));
const check = spawnSync('swift', [`${root}scripts/spellcheck.swift`, 'en', 'en_GB'], {
  input: candidates.join('\n'),
  encoding: 'utf8',
  maxBuffer: 1 << 28,
});
if (check.status !== 0) {
  console.error(check.stderr);
  process.exit(1);
}
const accepted = check.stdout.split('\n').filter(Boolean);
// Positive control: an empty answer means the spell checker did not run, not that no form exists.
if (accepted.length < 1000 || !accepted.includes('alarms')) {
  console.error(`word-list: the spell checker accepted ${accepted.length} forms and not "alarms"; refusing to write.`);
  process.exit(1);
}

const words = [...new Set([...heads, ...accepted])].sort();
writeFileSync(out, `${JSON.stringify(words.join(' '))}\n`);
console.log(
  `word-list: ${heads.size} headwords, ${candidates.length} candidate forms, ${accepted.length} accepted, ` +
    `${words.length} words, ${Buffer.byteLength(readFileSync(out))} bytes in src/engine/words.json`,
);
