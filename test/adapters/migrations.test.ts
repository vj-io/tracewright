// Status: generated, not run
import { beforeEach, describe, expect, it, vi } from 'vitest';

const runner = vi.hoisted(() => {
  const r = { enqueue: (() => undefined) as unknown as ReturnType<typeof vi.fn>, run: vi.fn() };
  r.enqueue = vi.fn(() => r);
  return r;
});
vi.mock('@forge/sql', () => ({ migrationRunner: runner, sql: {} }));

const store = new Map<string, unknown>();
vi.mock('@forge/kvs', () => {
  const kvs = {
    get: vi.fn(async (key: string) => store.get(key)),
    set: vi.fn(async (key: string, value: unknown) => void store.set(key, value)),
    delete: vi.fn(async (key: string) => void store.delete(key)),
  };
  return { kvs, default: kvs };
});

import { MIGRATIONS, migrateSchema } from '../../src/migrations';

beforeEach(() => {
  store.clear();
  runner.enqueue.mockClear();
  runner.run.mockReset();
});

function fakeTime() {
  let t = 0;
  return { now: () => t, sleep: vi.fn(async (ms: number) => void (t += ms)) };
}

describe('migrations', () => {
  it('defines v001 to v006, one table each, in order', () => {
    expect(MIGRATIONS.map(([name]) => name)).toEqual([
      'v001_create_tw_artifact',
      'v002_create_tw_link',
      'v003_create_tw_change',
      'v004_create_tw_evidence',
      'v005_create_tw_impact',
      'v006_create_tw_audit',
    ]);
    for (const [name, ddl] of MIGRATIONS) {
      expect(ddl).toMatch(new RegExp(`^CREATE TABLE IF NOT EXISTS ${name.slice(12)} \\(`));
      expect(ddl).not.toMatch(/AUTO_INCREMENT|ENUM|FOREIGN KEY/i);
    }
  });

  it('retries with 2 s pauses, then sets schema:version to 6', async () => {
    runner.run
      .mockRejectedValueOnce(new Error('DDL rate limit'))
      .mockRejectedValueOnce(new Error('DDL rate limit'))
      .mockResolvedValueOnce(['v001_create_tw_artifact']);
    const time = fakeTime();
    const result = await migrateSchema(time);
    expect(result).toEqual({ ok: true, attempts: 3, ran: ['v001_create_tw_artifact'] });
    expect(time.sleep).toHaveBeenCalledTimes(2);
    expect(time.sleep).toHaveBeenCalledWith(2000);
    expect(runner.enqueue).toHaveBeenCalledTimes(6);
    expect(store.get('schema:version')).toBe(6);
  });

  it('gives up after 60 s without setting the version', async () => {
    runner.run.mockRejectedValue(new Error('still limited'));
    const time = fakeTime();
    const result = await migrateSchema(time);
    expect(result.ok).toBe(false);
    expect(result.attempts).toBe(30);
    expect(store.has('schema:version')).toBe(false);
  });
});
