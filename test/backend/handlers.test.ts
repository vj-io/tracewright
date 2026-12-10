// Status: generated, not run
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  schemaVersion: null as number | null,
  connection: undefined as any,
  migrate: vi.fn(),
  pushes: [] as [string, unknown][],
}));

vi.mock('../../src/adapters/kvs', () => ({
  getSchemaVersion: async () => m.schemaVersion,
  getGraphConnection: async () => m.connection,
}));
vi.mock('../../src/migrations', () => ({ migrateSchema: m.migrate, SCHEMA_VERSION: 6 }));
vi.mock('../../src/adapters/queue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/adapters/queue')>();
  return {
    ...actual,
    pushMigration: async (trigger: string) => void m.pushes.push(['migration', trigger]),
    pushGraphSync: async (body: unknown) => void m.pushes.push(['graph', body]),
    pushRecompute: async (body: unknown) => void m.pushes.push(['recompute', body]),
  };
});

import * as index from '../../src/index';
import { runMigration } from '../../src/consumers/migration';
import { hourly } from '../../src/scheduled/hourly';

const names = JSON.parse(readFileSync(new URL('../../names.json', import.meta.url), 'utf8'));

beforeEach(() => {
  m.schemaVersion = null;
  m.connection = undefined;
  m.migrate.mockReset();
  m.pushes = [];
});

describe('runMigration', () => {
  it('finishes quietly when the schema is in place', async () => {
    m.migrate.mockResolvedValue({ ok: true, attempts: 1, ran: [] });
    expect(await runMigration({ body: {} })).toBeUndefined();
  });

  it('asks the queue to retry when the 60 s loop gave up', async () => {
    m.migrate.mockResolvedValue({ ok: false, attempts: 30, error: 'DDL limit' });
    const result = await runMigration({ body: {} });
    // The queue reads the serialised form: { _retry: true, retryOptions }.
    expect(JSON.parse(JSON.stringify(result))).toEqual({
      _retry: true,
      retryOptions: { retryAfter: 60, retryReason: 'FUNCTION_RETRY_REQUEST' },
    });
  });
});

describe('hourly', () => {
  it('re-queues the migration while schema:version is missing', async () => {
    await hourly();
    expect(m.pushes).toEqual([['migration', 'hourly']]);
  });

  it('queues a graph sync when a connection exists, and nothing else once the schema is in place', async () => {
    m.schemaVersion = 6;
    m.connection = { connectionId: 'c', connectedAt: '2026-12-19T06:00:00Z' };
    await hourly();
    expect(m.pushes).toEqual([['graph', { type: 'evidence' }]]);
    m.pushes = [];
    m.connection = undefined;
    await hourly();
    expect(m.pushes).toEqual([]);
  });
});

describe('index exports', () => {
  // actCreateReverificationTasks is 28 characters; Forge function keys allow 23 (forge lint).
  const functionKeys = names.functions.map((f: string) =>
    f === 'actCreateReverificationTasks' ? 'actCreateReverifyTasks' : f,
  );

  it('exports a handler for every function key', () => {
    for (const key of functionKeys) expect(typeof (index as Record<string, unknown>)[key], key).toBe('function');
  });

  it('returns a well-formed INTERNAL result from each phase-2 stub instead of throwing', async () => {
    const stubs = ['recompute', ...functionKeys.filter((k: string) => k.startsWith('act'))];
    for (const key of stubs) {
      const result = await (index as Record<string, (...a: unknown[]) => unknown>)[key]({ body: {} }, {});
      expect(result, key).toEqual({ ok: false, error: { code: 'INTERNAL', message: expect.stringContaining('not wired yet') } });
    }
  });

  it('answers every resolver name with the stub envelope', async () => {
    for (const name of names.resolvers) {
      const result = await index.resolver({ call: { functionKey: name, payload: {} }, context: {} } as never);
      expect(result, name).toEqual({ ok: false, error: { code: 'INTERNAL', message: expect.stringContaining('not wired yet') } });
    }
  });
});
