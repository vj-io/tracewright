// Status: run locally
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  schemaVersion: null as number | null,
  connection: undefined as any,
  migrate: vi.fn(),
  pushes: [] as [string, unknown][],
}));

vi.mock('../../src/adapters/kvs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/adapters/kvs')>()),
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

describe('index exports', () => {
  // actCreateReverificationTasks is 28 characters; Forge function keys allow 23 (forge lint).
  const functionKeys = names.functions.map((f: string) =>
    f === 'actCreateReverificationTasks' ? 'actCreateReverifyTasks' : f,
  );

  it('exports a handler for every function key', () => {
    for (const key of functionKeys) expect(typeof (index as Record<string, unknown>)[key], key).toBe('function');
  });

  it('answers every resolver name with an envelope (SETUP_PENDING before the schema exists)', async () => {
    for (const name of names.resolvers) {
      const result = await index.resolver({ call: { functionKey: name, payload: {} }, context: {} } as never);
      expect(result, name).toEqual({ ok: false, error: { code: 'SETUP_PENDING', message: expect.any(String) } });
    }
  });

  it('answers every action with a summary instead of throwing before the schema exists', async () => {
    for (const key of functionKeys.filter((k: string) => k.startsWith('act'))) {
      const result = await (index as Record<string, (...a: unknown[]) => Promise<any>>)[key]({}, {});
      expect(result, key).toMatchObject({ summary: expect.any(String), error: 'SETUP_PENDING', hiddenCount: 0 });
    }
  });
});
