// Status: generated, not run
import { beforeEach, describe, expect, it, vi } from 'vitest';

const setObjects = vi.hoisted(() => vi.fn());
vi.mock('@forge/teamwork-graph', () => ({ graph: { setObjects }, default: { setObjects } }));

import { GRAPH_BATCH_SIZE, buildEvidenceDocument, inBatches, publishDocuments } from '../../src/connector/publish';
import type { EvidenceRecord } from '../../src/adapters/sql';

const REQUIREMENT_TEXT = 'The ventilator shall raise a high-priority alarm when no breath is detected for 30 s.';

const run: EvidenceRecord = {
  evidenceId: '01JF3N0AAAAAAAAAAAAAAAAAAA',
  projectId: '10000',
  kind: 'run',
  testIssueId: '10015',
  linkId: null,
  result: 'pass',
  source: 'bench',
  externalRunId: 'bench-2026-12-19-0042',
  reportUrl: 'https://bench.example/reports/0042',
  summary: 'Apnoea alarm raised at 28.4 s (limit 30 s)',
  covers: { '10015': 1, '10008': 2 },
  actorAccountId: null,
  runAt: '2026-12-19T06:12:00Z',
  recordedAt: '2026-12-19T06:12:04Z',
  graphStatus: 'pending',
  graphExternalId: null,
};

const input = {
  evidence: run,
  testKey: 'VENT-15',
  covered: [{ key: 'VENT-8', revision: 2 }],
  siteUrl: 'https://example.atlassian.net',
};

// A block body: a function returned from beforeEach would be run as a cleanup hook.
beforeEach(() => {
  setObjects.mockReset();
});

describe('evidence document builder', () => {
  it('follows API spec 5.2, adjusted to the shipped SDK types', () => {
    expect(buildEvidenceDocument(input)).toEqual({
      schemaVersion: '1.0',
      id: 'tw-evidence-01JF3N0AAAAAAAAAAAAAAAAAAA',
      updateSequenceNumber: 1797660724,
      displayName: 'Verification run bench-2026-12-19-0042: VENT-15 PASS',
      description: 'Apnoea alarm raised at 28.4 s (limit 30 s). Verifies VENT-8 at revision 2.',
      url: 'https://bench.example/reports/0042',
      createdAt: '2026-12-19T06:12:00Z',
      lastUpdatedAt: '2026-12-19T06:12:04Z',
      permissions: [{ accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' }] }] }],
      associations: {
        lastUpdatedAt: '2026-12-19T06:12:04Z',
        set: [{ associationType: 'issueIdOrKeys', values: ['VENT-15', 'VENT-8'] }],
      },
      'atlassian:document': {
        type: { category: 'DOCUMENT', mimeType: 'text/plain' },
        content: { mimeType: 'text/plain', text: 'Apnoea alarm raised at 28.4 s (limit 30 s). Verifies VENT-8 at revision 2.' },
      },
    });
  });

  it('links to the test issue when the report URL is not HTTPS', () => {
    const doc = buildEvidenceDocument({ ...input, evidence: { ...run, reportUrl: 'http://bench.local/0042', result: 'fail' } });
    expect(doc.url).toBe('https://example.atlassian.net/browse/VENT-15');
    expect(doc.displayName).toBe('Verification run bench-2026-12-19-0042: VENT-15 FAIL');
  });

  it('never carries requirement text, only keys, the result and the run summary', () => {
    // The builder has no input for requirement text; check that nothing like it leaks in.
    const json = JSON.stringify(buildEvidenceDocument(input));
    expect(json).not.toContain(REQUIREMENT_TEXT);
    expect(json).not.toContain('shall');
    expect(Object.keys(input).sort()).toEqual(['covered', 'evidence', 'siteUrl', 'testKey']);
  });

  it('lists several covered items in order', () => {
    const doc = buildEvidenceDocument({
      ...input,
      covered: [
        { key: 'VENT-8', revision: 2 },
        { key: 'VENT-10', revision: 1 },
      ],
    });
    expect(doc.description).toBe(
      'Apnoea alarm raised at 28.4 s (limit 30 s). Verifies VENT-8 at revision 2, VENT-10 at revision 1.',
    );
  });
});

describe('publishing', () => {
  it('splits into batches of 100', () => {
    expect(GRAPH_BATCH_SIZE).toBe(100);
    expect(inBatches(Array.from({ length: 250 }, (_, i) => i)).map((b) => b.length)).toEqual([100, 100, 50]);
  });

  it('calls setObjects once per batch with the connection id, and maps results back', async () => {
    const docs = Array.from({ length: 250 }, (_, i) =>
      buildEvidenceDocument({ ...input, evidence: { ...run, evidenceId: `E${String(i).padStart(3, '0')}` } }),
    );
    setObjects.mockImplementation(async ({ objects }: { objects: { id: string }[] }) => ({
      success: true,
      results: {
        accepted: objects.filter((o) => o.id !== 'tw-evidence-E007').map((o) => ({ entityType: 'atlassian:document', entityId: { id: o.id } })),
        rejected: objects
          .filter((o) => o.id === 'tw-evidence-E007')
          .map((o) => ({ key: { entityType: 'atlassian:document', entityId: { id: o.id } }, errors: [{ key: 'url', message: 'bad url' }] })),
      },
    }));
    const result = await publishDocuments(docs, 'conn-1');
    expect(setObjects).toHaveBeenCalledTimes(3);
    expect(setObjects.mock.calls.map(([req]) => req.objects.length)).toEqual([100, 100, 50]);
    expect(setObjects.mock.calls.every(([req]) => req.connectionId === 'conn-1')).toBe(true);
    expect(result.accepted).toHaveLength(249);
    expect(result.rejected).toEqual([{ evidenceId: 'E007', reason: 'url: bad url' }]);
    expect(result.failed).toEqual([]);
  });

  it('reports a failed call as failed, not rejected, so the rows stay pending', async () => {
    setObjects.mockResolvedValue({ success: false, error: 'Too many requests' });
    const result = await publishDocuments([buildEvidenceDocument(input)], 'conn-1');
    expect(result.failed).toEqual(['01JF3N0AAAAAAAAAAAAAAAAAAA']);
    expect(result.error).toBe('Too many requests');
    expect(result.rejected).toEqual([]);
  });
});
