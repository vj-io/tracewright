// Status: run locally
// Jira issue and issue link events. Only marks the issue as pending and queues a recompute:
// the consumer re-fetches from Jira, so duplicates and out-of-order events do no harm.
import { setPending } from '../adapters/kvs';
import { pushRecompute, recomputeDelaySeconds } from '../adapters/queue';
import { toIso } from '../lib/time';

type IssueLinkPayload = { id?: string | number; sourceIssueId?: string | number; destinationIssueId?: string | number };

export type ProductEvent = {
  eventType: string;
  /** The user behind the event. Issue events are documented with atlassianId; user.accountId is read
   * too, and the consumer falls back to the changelog author when neither is present (docs/spikes.md). */
  atlassianId?: string;
  user?: { accountId?: string };
  issue?: { id?: string | number; key?: string };
  // Link events are documented with these fields; whether they sit under `issueLink` is to be
  // confirmed on a live site (spike S3), so both places are read.
  issueLink?: IssueLinkPayload;
} & IssueLinkPayload;

export async function onProductEvent(event: ProductEvent): Promise<void> {
  const at = toIso(new Date());
  const delay = recomputeDelaySeconds();

  if (event.eventType.includes(':issuelink')) {
    const link = event.issueLink ?? event;
    if (link.id === undefined) return logSkip(event);
    const ends = [link.sourceIssueId, link.destinationIssueId].filter((id) => id !== undefined).map(String);
    for (const issueId of ends) await setPending(issueId, at);
    await pushRecompute(
      [
        {
          type: 'link',
          linkId: String(link.id),
          sourceIssueId: link.sourceIssueId === undefined ? undefined : String(link.sourceIssueId),
          destinationIssueId: link.destinationIssueId === undefined ? undefined : String(link.destinationIssueId),
          eventType: event.eventType,
        },
      ],
      delay,
    );
    return;
  }

  const issueId = event.issue?.id;
  if (issueId === undefined) return logSkip(event);
  await setPending(String(issueId), at);
  await pushRecompute(
    [{ type: 'issue', issueId: String(issueId), eventType: event.eventType, actorAccountId: event.atlassianId ?? event.user?.accountId }],
    delay,
  );
}

function logSkip(event: ProductEvent): void {
  console.warn('Ignored a product event without an id', event.eventType);
}
