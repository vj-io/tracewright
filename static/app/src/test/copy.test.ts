// Status: run locally
// Copy rules over every UI source file: no claims the product cannot make, no exclamation marks.
import { describe, expect, it } from 'vitest';
import { FOOTER } from '../setup/SetupPage';

const SOURCES = import.meta.glob<string>(['../**/*.{ts,tsx,css}', '!./**'], {
  query: '?raw',
  import: 'default',
  eager: true,
});
const all = Object.entries(SOURCES);

describe('copy rules', () => {
  it('examines the UI sources', () => expect(all.length).toBeGreaterThan(20));

  it.each(all)('%s has no forbidden claim words', (_name, text) => {
    expect(text).not.toMatch(/\b(compliant|compliance|certified|validated|guarantee[sd]?)\b/i);
  });

  it.each(all)('%s has no exclamation mark in quoted text', (_name, text) => {
    const strings = text.match(/(['"`])(?:(?!\1)[^\\\n]|\\.)*\1/g) ?? [];
    expect(strings.filter((s) => /[A-Za-z][^=]*![^=]/.test(s) || /[a-z]!['"`]$/.test(s))).toEqual([]);
  });

  it('the setup footer is exact', () => {
    expect(FOOTER).toBe('Tracewright supports your quality system. It does not replace it.');
  });
});
