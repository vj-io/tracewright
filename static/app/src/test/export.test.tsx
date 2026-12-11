// Status: run locally
// CSV exports: quoting and the formula guard, the two tables, and each Export CSV action producing
// its header row through both the Blob download and the copyable text in the dialog.
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ExportCsvButton } from '../components/ExportCsv';
import { CHANGES_HEADER, TRACE_MATRIX_HEADER, changesCsv, csvCell, csvFileName, toCsv, traceMatrixCsv } from '../csv';
import * as S from '../mock/scenario';
import { mockUrl } from './util';

/** A reader written apart from the builder: RFC 4180 fields, quoted or not, CRLF records. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') (field += '"'), i++;
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') row.push(field), (field = '');
    else if (ch === '\r' && text[i + 1] === '\n') row.push(field), rows.push(row), (row = []), (field = ''), i++;
    else field += ch;
  }
  if (field || row.length) row.push(field), rows.push(row);
  return rows;
}

describe('csv cells', () => {
  it.each([
    ['plain', 'plain'],
    ['20 → 30', '20 → 30'],
    ['a,b', '"a,b"'],
    ['say "hi"', '"say ""hi"""'],
    ['line 1\nline 2', '"line 1\nline 2"'],
    ['cr\rhere', '"cr\rhere"'],
    ['', ''],
  ])('quotes %j only when it must (RFC 4180)', (value, expected) => {
    expect(csvCell(value)).toBe(expected);
  });

  it.each([
    ['=SUM(A1:A9)', "'=SUM(A1:A9)"],
    ['+1', "'+1"],
    ['-2', "'-2"],
    ['@cmd', "'@cmd"],
    ['\tx', "'\tx"],
    ['=HYPERLINK("http://x","y")', `"'=HYPERLINK(""http://x"",""y"")"`],
  ])('defuses a formula: %j', (value, expected) => {
    expect(csvCell(value)).toBe(expected);
  });

  it('leaves numbers and missing values readable', () => {
    expect(csvCell(3)).toBe('3');
    expect(csvCell(undefined)).toBe('');
    expect(csvCell('mid=dle')).toBe('mid=dle');
  });

  it('a document round-trips through an independent reader, CRLF line ends', () => {
    const tricky = ['a,b', 'say "hi"', 'two\r\nlines', '=1+1', 'ok'];
    const csv = toCsv(['h1', 'h2', 'h3', 'h4', 'h5'], [tricky]);
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(csv.split('\r\n')[0]).toBe('h1,h2,h3,h4,h5');
    expect(parseCsv(csv)).toEqual([['h1', 'h2', 'h3', 'h4', 'h5'], ['a,b', 'say "hi"', 'two\r\nlines', "'=1+1", 'ok']]);
  });

  it('names files by project, table and local date', () => {
    expect(csvFileName('VENT', 'trace-matrix', new Date(2026, 11, 11, 23, 59))).toBe('tracewright-VENT-trace-matrix-2026-12-11.csv');
    expect(csvFileName('VENT', 'changes', new Date(2027, 0, 2))).toBe('tracewright-VENT-changes-2027-01-02.csv');
  });
});

describe('csv tables', () => {
  it('trace matrix: one row per link with state, severity and the latest proof', () => {
    const q = { step: 3, flags: new Set<string>() };
    const links = S.allLinks(q, S.freshState());
    const rows = parseCsv(traceMatrixCsv(links));
    expect(rows[0]).toEqual(TRACE_MATRIX_HEADER);
    expect(rows).toHaveLength(links.length + 1);
    const col = (name: string) => TRACE_MATRIX_HEADER.indexOf(name);
    // Step 3: the backup ventilation test failed its run (7.4 s, limit 5 s).
    const failed = rows.filter((r) => r[col('State')] === 'Failed');
    expect(failed.length).toBeGreaterThan(0);
    for (const r of failed) {
      expect(r[col('Evidence result')]).toBe('fail');
      expect(r[col('Last evidence')]).toMatch(/7\.4 s/);
      expect(r[col('Evidence time')]).toMatch(/^\d{4}-\d\d-\d\dT/);
    }
    const suspect = rows.filter((r) => r[col('State')] === 'Suspect');
    expect(suspect.every((r) => r[col('Evidence result')] === '' && r[col('Last confirmation by')] === '')).toBe(true);
    expect(rows.slice(1).every((r) => ['1', '2', '3'].includes(r[col('Hazard severity')]))).toBe(true);
  });

  it('trace matrix: a confirmation fills who and when; a hidden end reads "Hidden item"', () => {
    const confirmed = parseCsv(traceMatrixCsv(S.allLinks({ step: 5, flags: new Set() }, S.freshState())));
    const by = TRACE_MATRIX_HEADER.indexOf('Last confirmation by');
    expect(confirmed.filter((r) => r[by] === 'Priya Shah').length).toBeGreaterThan(0);
    const hidden = parseCsv(traceMatrixCsv(S.allLinks({ step: 2, flags: new Set(['redacted']) }, S.freshState())));
    const row = hidden.find((r) => r[0] === 'Hidden item')!;
    expect(row[1]).toBe(''); // no kind for a hidden item
    expect(hidden.flat().join(' ')).not.toContain('VENT-16');
  });

  it('changes: one row per change with rule and old and new fragments', () => {
    const changes = S.changes({ step: 2, flags: new Set() }, S.freshState());
    const rows = parseCsv(changesCsv(changes));
    expect(rows[0]).toEqual(CHANGES_HEADER);
    expect(rows.slice(1).map((r) => [r[0], r[2], r[3], r[4], r[5], r[6], r[7]])).toEqual([
      ['VENT-14', 'Marco Bianchi', 'Semantic', 'Low risk · reworded', 'word changed', 'record', 'store'],
      ['VENT-8', 'Marco Bianchi', 'Semantic', 'High risk', 'number', '20', '30'],
      ['VENT-13', 'Marco Bianchi', 'Editorial', '', 'spelling', 'adjustible', 'adjustable'],
    ]);
  });

  it('changes: several rule hits line up across Rule, Old and New', () => {
    const [row] = parseCsv(
      changesCsv([
        {
          changeId: 'c1',
          issueKey: 'VENT-8',
          classification: 'semantic',
          risk: 'high',
          reasons: [{ rule: 'WORD_ADDED', after: 'alarm' }, { rule: 'NUMBER', before: '20', after: '30' }],
          fromRevision: 1,
          toRevision: 2,
          at: '2026-12-11T06:00:00.000Z',
        },
      ]),
    ).slice(1);
    expect(row.slice(3)).toEqual(['Semantic', 'High risk', 'word added; number', '; 20', 'alarm; 30']);
  });
});

afterEach(() => {
  delete (URL as { createObjectURL?: unknown }).createObjectURL;
  delete (URL as { revokeObjectURL?: unknown }).revokeObjectURL;
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
});

/** Textarea values use LF line ends whatever the CSV holds; compare line by line. */
const lines = (text: string) => text.split(/\r?\n/);

/** Stubs the Blob URL API jsdom lacks and keeps the anchor click from navigating; returns what was saved. */
function captureDownloads() {
  const saved: { name: string; blob: Blob }[] = [];
  let last: Blob | undefined;
  URL.createObjectURL = vi.fn((b: Blob) => ((last = b), 'blob:mock'));
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push({ name: this.download, blob: last! });
  });
  return saved;
}

async function exportFrom(params: string, title: string) {
  mockUrl(`module=tw-release-page&${params}`);
  render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));
  const dialog = await screen.findByRole('dialog', { name: title });
  const text = (within(dialog).getByLabelText('CSV') as HTMLTextAreaElement).value;
  return { dialog, text };
}

describe('Export CSV actions', () => {
  it('readiness: the trace matrix downloads as a Blob and shows in the dialog, header first', async () => {
    const saved = captureDownloads();
    const { text } = await exportFrom('step=2', 'Export trace matrix');
    expect(lines(text)[0]).toBe(TRACE_MATRIX_HEADER.join(','));
    expect(saved).toHaveLength(1);
    expect(saved[0].name).toBe(csvFileName('VENT', 'trace-matrix'));
    const bytes = new Uint8Array(await saved[0].blob.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // byte order mark, so spreadsheets read UTF-8
    const blob = await saved[0].blob.text(); // UTF-8 decoding drops the mark
    const rows = parseCsv(blob);
    expect(rows[0]).toEqual(TRACE_MATRIX_HEADER);
    expect(rows).toHaveLength(24); // the 23 links of the VX-200 demo, proven ones included, plus the header
    expect(lines(blob)).toEqual(lines(text));
  });

  it('changes: header row, and the file is named for changes', async () => {
    const saved = captureDownloads();
    const { text } = await exportFrom('step=2&tab=changes', 'Export changes');
    expect(lines(text)[0]).toBe(CHANGES_HEADER.join(','));
    expect(saved[0].name).toBe(csvFileName('VENT', 'changes'));
  });

  it('audit: the server CSV gets the same dialog', async () => {
    captureDownloads();
    const { text } = await exportFrom('step=5&tab=audit', 'Export audit log');
    expect(lines(text)[0]).toBe('at,actor,action,target_type,target_id,detail');
  });

  it('Copy uses the clipboard when the frame allows it', async () => {
    captureDownloads();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { dialog, text } = await exportFrom('step=2', 'Export trace matrix');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(lines(String((writeText.mock.calls[0] as unknown[])[0]))).toEqual(lines(text));
    expect(await within(dialog).findByText('Copied to the clipboard.')).toBeTruthy();
  });

  it('Copy falls back to selecting the text when the clipboard is refused', async () => {
    captureDownloads();
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(async () => Promise.reject(new Error('denied'))) },
      configurable: true,
    });
    const { dialog, text } = await exportFrom('step=2', 'Export trace matrix');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Copy' }));
    expect(await within(dialog).findByText(/^Selected\. Press Ctrl\+C/)).toBeTruthy();
    const area = within(dialog).getByLabelText('CSV') as HTMLTextAreaElement;
    await waitFor(() => expect(document.activeElement).toBe(area));
    expect([area.selectionStart, area.selectionEnd]).toEqual([0, text.length]);
  });

  it('a failed load shows the error in the dialog with Retry, and no download', async () => {
    const saved = captureDownloads();
    render(<ExportCsvButton what="trace matrix" load={async () => ({ ok: false, error: { code: 'INTERNAL', message: 'SQL timed out.' } })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    const dialog = await screen.findByRole('dialog', { name: 'Export trace matrix' });
    expect(within(dialog).getByText('Error code: INTERNAL')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(saved).toHaveLength(0);
  });
});
