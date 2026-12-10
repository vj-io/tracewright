// Status: run locally
// Engine spec section 3: content, normalisation and hash.
import { describe, expect, it } from 'vitest';
import { adfToText, buildContent, contentHash, normalizeText } from '../../src/engine/normalize';

const doc = (...content: unknown[]) => ({ type: 'doc', version: 1, content });
const para = (...content: unknown[]) => ({ type: 'paragraph', content });
const text = (t: string, marks?: unknown[]) => ({ type: 'text', text: t, ...(marks ? { marks } : {}) });

describe('adfToText', () => {
  it('joins blocks with a newline', () => {
    expect(adfToText(doc(para(text('First.')), para(text('Second.'))))).toBe('First.\nSecond.');
  });

  it('renders a hard break as a newline', () => {
    expect(adfToText(doc(para(text('Line one'), { type: 'hardBreak' }, text('line two'))))).toBe(
      'Line one\nline two',
    );
  });

  it('concatenates text nodes and ignores marks', () => {
    const adf = doc(para(text('The valve shall '), text('open', [{ type: 'strong' }]), text(' fast.')));
    expect(adfToText(adf)).toBe('The valve shall open fast.');
  });

  it('ignores media, captions included', () => {
    const media = {
      type: 'mediaSingle',
      content: [{ type: 'media', attrs: { id: 'x', type: 'file' } }, { type: 'caption', content: [text('Figure 1')] }],
    };
    expect(adfToText(doc(para(text('Before')), media, para(text('After'))))).toBe('Before\nAfter');
  });

  it('walks nested blocks: headings, lists, list items', () => {
    const adf = doc(
      { type: 'heading', attrs: { level: 2 }, content: [text('Limits')] },
      {
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [para(text('20 s'))] },
          { type: 'listItem', content: [para(text('40 cmH2O'))] },
        ],
      },
    );
    expect(adfToText(adf)).toBe('Limits\n20 s\n40 cmH2O');
  });

  it('returns an empty string for an empty description (null, undefined, empty doc)', () => {
    expect(adfToText(null)).toBe('');
    expect(adfToText(undefined)).toBe('');
    expect(adfToText(doc())).toBe('');
  });

  it('passes a plain-text description through', () => {
    expect(adfToText('Already plain text.')).toBe('Already plain text.');
  });
});

describe('normalizeText', () => {
  it('applies NFKC: cmH₂O becomes cmH2O', () => {
    expect(normalizeText('40 cmH₂O')).toBe('40 cmH2O');
  });

  it('collapses every run of whitespace to one space and trims', () => {
    expect(normalizeText('  Alarm  volume\n\tfloor   ')).toBe('Alarm volume floor');
  });
});

describe('buildContent', () => {
  it('is summary, a newline, and the normalised description', () => {
    const adf = doc(para(text('Alarm  volume')), para(text('shall not drop.')));
    expect(buildContent('REQ:  Alarm volume floor ', adf)).toBe('REQ: Alarm volume floor\nAlarm volume shall not drop.');
  });

  it('handles an empty description', () => {
    expect(buildContent('REQ: Alarm event log', null)).toBe('REQ: Alarm event log\n');
  });
});

describe('contentHash', () => {
  it('is SHA-256 as 64 lower-case hex characters', () => {
    // Known SHA-256 test vector for "abc" (FIPS 180-2).
    expect(contentHash('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(contentHash('anything')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('keeps case and punctuation, so every visible edit changes the hash', () => {
    expect(contentHash('The ventilator')).not.toBe(contentHash('the ventilator'));
    expect(contentHash('a timestamp')).not.toBe(contentHash('a timestamp.'));
  });

  it('is equal for edits that normalisation removes (vectors 8 and 21)', () => {
    expect(contentHash(buildContent('S', 'alarm  volume'))).toBe(contentHash(buildContent('S', 'alarm volume')));
    expect(contentHash(buildContent('S', '40 cmH₂O'))).toBe(contentHash(buildContent('S', '40 cmH2O')));
  });
});
