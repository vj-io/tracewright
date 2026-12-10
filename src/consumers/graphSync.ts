// Status: run locally
// Publishes verification runs to Teamwork Graph for projects that opted in (ADR-008).
// Proof never depends on this: a run that is not published is still evidence.
import type { AsyncEvent } from '@forge/events';
import { appendAudit, getArtifact, listEvidenceForGraph, setEvidenceGraphStatus, type EvidenceRecord, type GraphStatus } from '../adapters/sql';
import { getGraphConnection, getSettings } from '../adapters/kvs';
import { consumerJira } from '../adapters/jira';
import { retryLater, type GraphSyncEvent } from '../adapters/queue';
import { buildEvidenceDocument, evidenceDocId, publishDocuments } from '../connector/publish';
import { newId } from '../lib/ids';
import { toIso } from '../lib/time';

const ROWS_PER_RUN = 500;

export async function graphSync(event: Pick<AsyncEvent, 'body'>) {
  const body = event.body as GraphSyncEvent;
  const statuses: GraphStatus[] = body?.type === 'resync' ? ['pending', 'skipped'] : ['pending'];
  const [rows, connection, settings] = await Promise.all([
    listEvidenceForGraph(statuses, ROWS_PER_RUN),
    getGraphConnection(),
    getSettings(),
  ]);
  const publishOn = process.env.TW_GRAPH_PUBLISH_ENABLED !== 'false' && connection !== undefined;

  const ready: EvidenceRecord[] = [];
  for (const row of rows) {
    if (!publishOn || !settings.graphPublishProjects.includes(row.projectId)) {
      if (row.graphStatus !== 'skipped') await setEvidenceGraphStatus(row.evidenceId, 'skipped', null);
    } else if (row.testIssueId && Object.keys(row.covers).length > 0) {
      ready.push(row);
    }
    // Otherwise recompute has not stamped covers yet; it queues this sync again when it has.
  }
  if (ready.length === 0 || !connection) return;

  const { baseUrl } = await consumerJira.getServerInfo();
  const keyOf = await artifactKeys(ready);
  const docs = ready.flatMap((row) => {
    const testKey = keyOf.get(row.testIssueId!);
    if (!testKey) return [];
    const covered = Object.entries(row.covers)
      .filter(([issueId]) => issueId !== row.testIssueId && keyOf.has(issueId))
      .map(([issueId, revision]) => ({ key: keyOf.get(issueId)!, revision }));
    return [buildEvidenceDocument({ evidence: row, testKey, covered, siteUrl: baseUrl })];
  });

  const result = await publishDocuments(docs, connection.connectionId);
  const byId = new Map(ready.map((r) => [r.evidenceId, r]));
  for (const id of result.accepted) await record(byId.get(id), keyOf, 'accepted');
  for (const { evidenceId, reason } of result.rejected) await record(byId.get(evidenceId), keyOf, 'rejected', reason);
  if (result.failed.length > 0) {
    console.warn('Teamwork Graph publish failed; retrying later', result.error);
    return retryLater(60);
  }
}

async function record(row: EvidenceRecord | undefined, keyOf: Map<string, string>, status: 'accepted' | 'rejected', reason?: string) {
  if (!row) return;
  const externalId = evidenceDocId(row.evidenceId);
  await setEvidenceGraphStatus(row.evidenceId, status, externalId);
  await appendAudit({
    auditId: newId(),
    projectId: row.projectId,
    at: toIso(new Date()),
    actor: 'app',
    action: 'GRAPH_PUBLISHED',
    target: row.evidenceId,
    detail: { testKey: keyOf.get(row.testIssueId ?? '') ?? null, status, externalId, ...(reason ? { reason } : {}) },
  });
}

/** Issue keys of every test and covered item, read once each. */
async function artifactKeys(rows: EvidenceRecord[]): Promise<Map<string, string>> {
  const ids = new Set(rows.flatMap((r) => [r.testIssueId!, ...Object.keys(r.covers)]));
  const keys = new Map<string, string>();
  for (const id of ids) {
    const artifact = await getArtifact(id);
    if (artifact) keys.set(id, artifact.issueKey);
  }
  return keys;
}
