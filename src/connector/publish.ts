// Status: run locally
// Verification runs as Teamwork Graph documents (API spec 5.2). A document carries keys, the result
// and the run summary. The builder takes no requirement text, so it cannot publish any (ER-19).
import { graph, type types } from '@forge/teamwork-graph';
import type { EvidenceRecord } from '../adapters/sql';

/** setObjects accepts at most 100 objects per call (SDK MAX_BULK_OBJECTS). */
export const GRAPH_BATCH_SIZE = 100;
/** The SDK README uses '1.0'; the API spec draft said '2.0'. Not seen live: the connector was never connected. */
const SCHEMA_VERSION = '1.0';
const ID_PREFIX = 'tw-evidence-';

export type EvidenceDocInput = {
  evidence: EvidenceRecord;
  testKey: string;
  /** Items the run proves, with the revision it applies to; the test itself is not listed. */
  covered: { key: string; revision: number }[];
  siteUrl: string;
};

export const evidenceDocId = (evidenceId: string) => `${ID_PREFIX}${evidenceId}`;

export function buildEvidenceDocument({ evidence, testKey, covered, siteUrl }: EvidenceDocInput): types.DocumentObject {
  const summary = evidence.summary.trim().replace(/[.\s]+$/, '');
  const verifies = covered.length ? ` Verifies ${covered.map((c) => `${c.key} at revision ${c.revision}`).join(', ')}.` : '';
  const description = `${summary}.${verifies}`;
  const runName = evidence.externalRunId ?? evidence.evidenceId;
  return {
    schemaVersion: SCHEMA_VERSION,
    id: evidenceDocId(evidence.evidenceId),
    // Record time in seconds, so a later publish of the same run wins.
    updateSequenceNumber: Math.floor(Date.parse(evidence.recordedAt) / 1000),
    displayName: `Verification run ${runName}: ${testKey} ${evidence.result.toUpperCase()}`,
    description,
    url: evidence.reportUrl?.startsWith('https://') ? evidence.reportUrl : `${siteUrl.replace(/\/$/, '')}/browse/${testKey}`,
    createdAt: evidence.runAt,
    lastUpdatedAt: evidence.recordedAt,
    permissions: [{ accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' }] }] }],
    associations: {
      lastUpdatedAt: evidence.recordedAt,
      set: [{ associationType: 'issueIdOrKeys', values: [testKey, ...covered.map((c) => c.key)] }],
    },
    'atlassian:document': {
      type: { category: 'DOCUMENT', mimeType: 'text/plain' },
      content: { mimeType: 'text/plain', text: description },
    },
  };
}

export function inBatches<T>(items: T[], size = GRAPH_BATCH_SIZE): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  return batches;
}

export type PublishResult = {
  accepted: string[];
  rejected: { evidenceId: string; reason: string }[];
  /** Evidence ids whose call failed as a whole (throttling, outage); they stay pending. */
  failed: string[];
  error?: string;
};

const evidenceIdOf = (entityId: Record<string, string> | undefined) => {
  const docId = Object.values(entityId ?? {}).find((v) => typeof v === 'string' && v.startsWith(ID_PREFIX));
  return docId?.slice(ID_PREFIX.length);
};

/** Ids neither accepted nor rejected in a successful call stay pending and are tried again. */
export async function publishDocuments(docs: types.DocumentObject[], connectionId: string): Promise<PublishResult> {
  const result: PublishResult = { accepted: [], rejected: [], failed: [] };
  for (const batch of inBatches(docs)) {
    const response = await graph.setObjects({ objects: batch, connectionId });
    if (!response.success) {
      result.failed.push(...batch.map((d) => d.id.slice(ID_PREFIX.length)));
      result.error = response.error ?? 'setObjects failed';
      continue;
    }
    for (const a of response.results?.accepted ?? []) {
      const id = evidenceIdOf(a.entityId);
      if (id) result.accepted.push(id);
    }
    for (const r of response.results?.rejected ?? []) {
      const id = evidenceIdOf(r.key?.entityId);
      if (id) result.rejected.push({ evidenceId: id, reason: r.errors.map((e) => `${e.key}: ${e.message}`).join('; ') });
    }
  }
  return result;
}
