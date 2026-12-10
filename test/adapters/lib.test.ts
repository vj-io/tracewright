// Status: generated, not run
import { describe, expect, it, vi } from 'vitest';
import { makeUlid } from '../../src/lib/ids';
import { fromSqlDateTime, isIsoInstant, toIso, toSqlDateTime } from '../../src/lib/time';
import { AppError, fail, guard, ok } from '../../src/lib/envelope';
import { newToken, sha256Hex, tokensEqual } from '../../src/lib/token';

describe('ULID generator', () => {
  it('makes 26 Crockford base32 characters', () => {
    const id = makeUlid()();
    expect(id).toMatch(/^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$/);
  });

  it('encodes the clock in the first 10 characters so ids sort by time', () => {
    const zeros = () => new Uint8Array(16);
    const early = makeUlid(() => 1_700_000_000_000, zeros)();
    const late = makeUlid(() => 1_700_000_000_001, zeros)();
    expect(early < late).toBe(true);
    expect(makeUlid(() => 0, zeros)()).toBe('0'.repeat(26));
    // 32^10 - 1 is the largest 48-bit-safe time; 31 is 'Z'
    expect(makeUlid(() => 2 ** 48 - 1, zeros)().slice(0, 10)).toBe('7ZZZZZZZZZ');
  });

  it('uses the random source for the last 16 characters', () => {
    const ones = () => new Uint8Array(16).fill(1);
    expect(makeUlid(() => 0, ones)().slice(10)).toBe('1'.repeat(16));
  });
});

describe('time conversion', () => {
  it('writes DATETIME without zone or milliseconds', () => {
    expect(toSqlDateTime('2026-12-19T06:12:00.123Z')).toBe('2026-12-19 06:12:00');
    expect(toSqlDateTime('2026-12-19T07:12:00+01:00')).toBe('2026-12-19 06:12:00');
  });

  it('reads DATETIME back as UTC ISO', () => {
    expect(fromSqlDateTime('2026-12-19 06:12:00')).toBe('2026-12-19T06:12:00Z');
    expect(fromSqlDateTime('2026-12-19T06:12:00')).toBe('2026-12-19T06:12:00Z');
    expect(fromSqlDateTime(new Date('2026-12-19T06:12:00Z'))).toBe('2026-12-19T06:12:00Z');
    expect(fromSqlDateTime(null)).toBeUndefined();
  });

  it('formats a Date as ISO without milliseconds', () => {
    expect(toIso(new Date('2026-12-19T06:12:00.999Z'))).toBe('2026-12-19T06:12:00Z');
  });

  it('accepts only ISO 8601 instants with a zone', () => {
    expect(isIsoInstant('2026-12-19T06:12:00Z')).toBe(true);
    expect(isIsoInstant('2026-12-19T06:12:00.5+05:30')).toBe(true);
    expect(isIsoInstant('2026-12-19 06:12:00')).toBe(false);
    expect(isIsoInstant('2026-12-19T06:12:00')).toBe(false);
    expect(isIsoInstant('2026-13-40T06:12:00Z')).toBe(false);
    expect(isIsoInstant('yesterday')).toBe(false);
  });
});

describe('envelope', () => {
  it('builds ok and fail shapes', () => {
    expect(ok(3)).toEqual({ ok: true, data: 3 });
    expect(fail('NOT_FOUND', 'gone')).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: 'gone' } });
  });

  it('turns any thrown error into INTERNAL without leaking its text', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const result = await guard(async () => {
      throw new Error('secret stack detail');
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('INTERNAL');
      expect(result.error.message).not.toContain('secret');
    }
    log.mockRestore();
  });

  it('keeps the code of an AppError', async () => {
    const result = await guard(() => {
      throw new AppError('FORBIDDEN', 'You need edit permission.');
    });
    expect(result).toEqual({ ok: false, error: { code: 'FORBIDDEN', message: 'You need edit permission.' } });
  });

  it('passes a returned envelope through', async () => {
    expect(await guard(() => ok('x'))).toEqual({ ok: true, data: 'x' });
  });
});

describe('token helpers', () => {
  it('hashes with SHA-256 as hex', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('compares hashes, including different lengths, without throwing', () => {
    const h = sha256Hex('token-1');
    expect(tokensEqual(h, sha256Hex('token-1'))).toBe(true);
    expect(tokensEqual(h, sha256Hex('token-2'))).toBe(false);
    expect(tokensEqual(h, 'short')).toBe(false);
  });

  it('makes long random tokens', () => {
    const a = newToken();
    expect(a.length).toBeGreaterThanOrEqual(40);
    expect(a).not.toBe(newToken());
  });
});
