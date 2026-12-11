// Status: run locally
// CSV exports of the project page, built in the browser from the views the page loads:
// RFC 4180 quoting, a guard against spreadsheet formulas, and a Blob download.
import type { ArtifactRef, ChangeSummary, LinkView } from '@shared/types';
import { RISK_LABEL } from './components/glossary';
import { KIND_LABEL, refLabel, ruleWord, STATE_LABEL } from './format';

export type Cell = string | number | undefined;

/** One field. A value starting with =, +, -, @, a tab or a carriage return gets a leading ' so a
 *  spreadsheet reads it as text, not a formula. A value holding a comma, a quote or a line break
 *  is quoted, with inner quotes doubled (RFC 4180). */
export function csvCell(value: Cell): string {
  let s = value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Header and rows, CRLF line ends as RFC 4180 asks. */
export function toCsv(header: string[], rows: Cell[][]): string {
  return [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

const kindOf = (r: ArtifactRef) => (r.redacted ? '' : KIND_LABEL[r.kind]);

export const TRACE_MATRIX_HEADER = [
  'From key',
  'From kind',
  'Link type',
  'To key',
  'To kind',
  'State',
  'Hazard severity',
  'Last evidence',
  'Evidence result',
  'Evidence time',
  'Last confirmation by',
  'Last confirmation at',
];

/** One row per link. A link view carries only its latest proof, so a row shows either the last
 *  run or baseline, or the last confirmation by a person, never both. A run's result is stated
 *  only where the link state fixes it: proven means it passed, failed means it failed. */
export function traceMatrixCsv(links: LinkView[]): string {
  const rows = links.map((l): Cell[] => {
    const p = l.provenBy;
    const confirmed = p?.kind === 'attestation';
    const sevs = [l.from, l.to].flatMap((r) => (r.redacted ? [] : [r.effSeverity]));
    const result = p?.kind === 'run' ? (l.state === 'proven' ? 'pass' : l.state === 'failed' ? 'fail' : '') : '';
    return [
      refLabel(l.from),
      kindOf(l.from),
      l.type,
      refLabel(l.to),
      kindOf(l.to),
      STATE_LABEL[l.state],
      sevs.length ? Math.max(...sevs) : '',
      p && !confirmed ? (p.source === 'simulated' ? `[simulated] ${p.summary}` : p.source === 'seed' ? `[demo data] ${p.summary}` : p.summary) : '',
      result,
      p && !confirmed ? p.at : '',
      confirmed ? (p.by ?? '') : '',
      confirmed ? p.at : '',
    ];
  });
  return toCsv(TRACE_MATRIX_HEADER, rows);
}

export const CHANGES_HEADER = ['Issue key', 'Time', 'Author', 'Classification', 'Risk', 'Rule', 'Old', 'New'];

/** One row per change. A change with several rule hits lists them in order, separated by "; ",
 *  in the Rule, Old and New columns alike, so the nth entries belong together. */
export function changesCsv(changes: ChangeSummary[]): string {
  const rows = changes.map((c): Cell[] => {
    const hits = c.reasons;
    const values = (pick: 'before' | 'after') => (hits.some((h) => h[pick] !== undefined) ? hits.map((h) => h[pick] ?? '').join('; ') : '');
    return [
      c.issueKey,
      c.at,
      c.actor ?? '',
      c.classification === 'semantic' ? 'Semantic' : 'Editorial',
      c.risk ? RISK_LABEL[c.risk] : '',
      hits.map((h) => ruleWord(h.rule)).join('; '),
      values('before'),
      values('after'),
    ];
  });
  return toCsv(CHANGES_HEADER, rows);
}

/** tracewright-VENT-trace-matrix-2026-12-11.csv, dated in the user's own time zone. */
export function csvFileName(projectKey: string, what: string, now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return `tracewright-${projectKey}-${what}-${date}.csv`;
}

/** Asks the browser to save the CSV as a file. A byte order mark lets spreadsheets read UTF-8.
 *  Returns false when the browser refused outright; a sandboxed frame can also drop the download
 *  without a word, so callers always offer the text as well. */
export function downloadCsv(filename: string, csv: string): boolean {
  try {
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000); // some browsers read the URL after click() returns
    return true;
  } catch {
    return false;
  }
}
