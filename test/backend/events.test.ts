// Status: run locally
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const pushes = vi.hoisted(() => [] as { queue: string; events: any[] }[]);
vi.mock('@forge/events', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@forge/events')>();
  class Queue {
    constructor(private readonly params: { key: string }) {}
    async push(events: unknown) {
      pushes.push({ queue: this.params.key, events: Array.isArray(events) ? events : [events] });
      return { jobId: 'job-1' };
    }
  }
  return { ...actual, Queue };
});

const store = new Map<string, unknown>();
vi.mock('@forge/kvs', () => {
  const kvs = {
    get: vi.fn(async (key: string) => store.get(key)),
    set: vi.fn(async (key: string, value: unknown) => void store.set(key, value)),
    delete: vi.fn(async (key: string) => void store.delete(key)),
  };
  return { kvs, default: kvs };
});

import { onProductEvent } from '../../src/events/onProductEvent';
import { enqueueMigration } from '../../src/events/lifecycle';
import { pushRecompute, recomputeDelaySeconds } from '../../src/adapters/queue';

beforeEach(() => {
  pushes.length = 0;
  store.clear();
});
afterEach(() => vi.unstubAllEnvs());

describe('onProductEvent', () => {
  it('marks the issue pending and pushes an issue event with delay and concurrency 1', async () => {
    await onProductEvent({
      eventType: 'avi:jira:updated:issue',
      atlassianId: 'acc-marco',
      issue: { id: '10008', key: 'VENT-8' },
    });
    expect(typeof store.get('pending:10008')).toBe('string');
    expect(pushes).toEqual([
      {
        queue: 'tw-recompute',
        events: [
          {
            body: { type: 'issue', issueId: '10008', eventType: 'avi:jira:updated:issue', actorAccountId: 'acc-marco' },
            delayInSeconds: 5,
            concurrency: { key: 'tw-recompute', limit: 1 },
          },
        ],
      },
    ]);
  });

  it('takes the editing user from user.accountId when atlassianId is absent, and sends none when neither is there', async () => {
    await onProductEvent({ eventType: 'avi:jira:updated:issue', user: { accountId: 'acc-priya' }, issue: { id: '10009' } });
    await onProductEvent({ eventType: 'avi:jira:updated:issue', issue: { id: '10010' } });
    expect(pushes.map((p) => p.events[0].body.actorAccountId)).toEqual(['acc-priya', undefined]);
  });

  it('marks both ends of a link and pushes a link event', async () => {
    vi.stubEnv('TW_RECOMPUTE_DELAY_SECONDS', '12');
    await onProductEvent({
      eventType: 'avi:jira:deleted:issuelink',
      issueLink: { id: '10113', sourceIssueId: '10015', destinationIssueId: '10008' },
    });
    expect(store.has('pending:10015')).toBe(true);
    expect(store.has('pending:10008')).toBe(true);
    expect(pushes[0].events[0]).toEqual({
      body: {
        type: 'link',
        linkId: '10113',
        sourceIssueId: '10015',
        destinationIssueId: '10008',
        eventType: 'avi:jira:deleted:issuelink',
      },
      delayInSeconds: 12,
      concurrency: { key: 'tw-recompute', limit: 1 },
    });
  });

  it('ignores an event it cannot read instead of throwing', async () => {
    await onProductEvent({ eventType: 'avi:jira:updated:issue' });
    expect(pushes).toHaveLength(0);
  });
});

describe('queue helpers', () => {
  it('reads the delay from TW_RECOMPUTE_DELAY_SECONDS within 0 to 900, default 5', () => {
    expect(recomputeDelaySeconds()).toBe(5);
    vi.stubEnv('TW_RECOMPUTE_DELAY_SECONDS', '5000');
    expect(recomputeDelaySeconds()).toBe(900);
    vi.stubEnv('TW_RECOMPUTE_DELAY_SECONDS', 'soon');
    expect(recomputeDelaySeconds()).toBe(5);
  });

  it('pushes at most 50 events per call', async () => {
    const events = Array.from({ length: 120 }, (_, i) => ({ type: 'evidence' as const, evidenceId: `E${i}`, testIssueId: '10015' }));
    await pushRecompute(events);
    expect(pushes.map((p) => p.events.length)).toEqual([50, 50, 20]);
  });
});

describe('enqueueMigration', () => {
  it('pushes one event to tw-migration', async () => {
    await enqueueMigration({ eventType: 'avi:forge:installed:app' });
    expect(pushes).toEqual([{ queue: 'tw-migration', events: [{ body: { trigger: 'avi:forge:installed:app' } }] }]);
  });
});
