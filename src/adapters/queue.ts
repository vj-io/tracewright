// Status: run locally
// The three queues. Event bodies carry ids and a type only (platform guide section 6).
import { InvocationError, InvocationErrorCode, Queue } from '@forge/events';

export const QUEUE_KEYS = { recompute: 'tw-recompute', migration: 'tw-migration', graphSync: 'tw-graph-sync' } as const;

/** The platform refuses more than 50 events in one push. */
const MAX_EVENTS_PER_PUSH = 50;

export type RecomputeEvent =
  | { type: 'issue'; issueId: string; eventType: string; actorAccountId?: string }
  | { type: 'link'; linkId: string; sourceIssueId?: string; destinationIssueId?: string; eventType: string }
  /** A run (testIssueId set) or an attestation or baseline (no test). */
  | { type: 'evidence'; evidenceId: string; testIssueId?: string }
  | { type: 'resync'; projectId: string; nextPageToken?: string }
  | { type: 'seed'; jobId: string };

/** `evidence`: publish pending runs. `resync`: also retry runs skipped earlier (after a new connection). */
export type GraphSyncEvent = { type: 'evidence' | 'resync' };

/** Seconds to wait after a Jira event so bursts of edits collapse into one run. 0 to 900, default 5. */
export function recomputeDelaySeconds(): number {
  const n = Number(process.env.TW_RECOMPUTE_DELAY_SECONDS ?? 5);
  if (!Number.isFinite(n)) return 5;
  return Math.min(Math.max(Math.trunc(n), 0), 900);
}

async function pushAll(queueKey: string, events: { body: Record<string, unknown>; delayInSeconds?: number; concurrency?: { key: string; limit: number } }[]) {
  const queue = new Queue({ key: queueKey });
  for (let i = 0; i < events.length; i += MAX_EVENTS_PER_PUSH) {
    await queue.push(events.slice(i, i + MAX_EVENTS_PER_PUSH));
  }
}

/** One recompute at a time per installation, so events for one issue never race. */
export async function pushRecompute(bodies: RecomputeEvent[], delayInSeconds = 0): Promise<void> {
  await pushAll(
    QUEUE_KEYS.recompute,
    bodies.map((body) => ({
      body,
      ...(delayInSeconds > 0 ? { delayInSeconds } : {}),
      concurrency: { key: QUEUE_KEYS.recompute, limit: 1 },
    })),
  );
}

export async function pushMigration(trigger: string): Promise<void> {
  await pushAll(QUEUE_KEYS.migration, [{ body: { trigger } }]);
}

export async function pushGraphSync(body: GraphSyncEvent): Promise<void> {
  await pushAll(QUEUE_KEYS.graphSync, [{ body, concurrency: { key: QUEUE_KEYS.graphSync, limit: 1 } }]);
}

/** What a consumer returns to have the queue run the event again later. */
export function retryLater(seconds: number): InvocationError {
  return new InvocationError({ retryAfter: Math.max(1, Math.ceil(seconds)), retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST });
}
