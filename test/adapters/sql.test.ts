// Status: run locally
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Prepared = { query: string; params: unknown[] };
const prepared: Prepared[] = [];
let nextRows: unknown[] = [];
/** Errors the next executes throw, in order. */
const failures: unknown[] = [];

vi.mock('@forge/sql', () => ({
  sql: {
    prepare: (query: string) => {
      const entry: Prepared = { query, params: [] };
      prepared.push(entry);
      const statement = {
        bindParams: (...params: unknown[]) => {
          entry.params = params;
          return statement;
        },
        execute: async () => {
          if (failures.length) throw failures.shift();
          return { rows: nextRows };
        },
      };
      return statement;
    },
  },
}));

import * as db from '../../src/adapters/sql';

// A value that would break the SQL if it were ever pasted into the text.
const EVIL = "x'); DROP TABLE tw_link; --";

beforeEach(() => {
  prepared.length = 0;
  nextRows = [];
  failures.length = 0;
});

function placeholders(query: string): number {
  return (query.match(/\?/g) ?? []).length;
}

const artifact: db.ArtifactRecord = {
  issueId: EVIL,
  issueKey: EVIL,
  projectId: EVIL,
  projectKey: EVIL,
  kind: 'requirement',
  title: EVIL,
  severity: 1,
  effSeverity: 3,
  contentText: EVIL,
  contentHash: EVIL,
  revision: 2,
  ownerAccountId: EVIL,
  fixVersions: [EVIL, '2.4.0'],
  deleted: false,
  createdAt: '2026-12-19T06:00:00Z',
  updatedAt: '2026-12-19T06:00:00Z',
};

const link: db.LinkRecord = {
  linkId: EVIL,
  projectId: EVIL,
  fromIssueId: EVIL,
  toIssueId: EVIL,
  linkType: 'verifies',
  state: 'suspect',
  suspectChangeId: EVIL,
  provenByEvidenceId: null,
  provenAt: null,
  taskIssueKey: EVIL,
  taskForChangeId: EVIL,
  createdAt: '2026-12-19T06:00:00Z',
  updatedAt: '2026-12-19T06:00:00Z',
};

const change: db.ChangeRecord = {
  changeId: EVIL,
  issueId: EVIL,
  projectId: EVIL,
  fromRevision: 1,
  toRevision: 2,
  beforeHash: EVIL,
  afterHash: EVIL,
  beforeText: EVIL,
  afterText: EVIL,
  classification: 'semantic',
  reasons: [{ rule: 'NUMBER', before: EVIL, after: '30' }],
  actorAccountId: EVIL,
  escalatedBy: null,
  escalationReason: null,
  escalatedAt: null,
  createdAt: '2026-12-19T06:02:11Z',
};

const evidence: db.EvidenceRecord = {
  evidenceId: EVIL,
  projectId: EVIL,
  kind: 'run',
  testIssueId: EVIL,
  linkId: null,
  result: 'pass',
  source: 'bench',
  externalRunId: EVIL,
  reportUrl: EVIL,
  summary: EVIL,
  covers: {},
  actorAccountId: null,
  runAt: '2026-12-19T06:12:00Z',
  recordedAt: '2026-12-19T06:12:04Z',
  graphStatus: 'pending',
  graphExternalId: null,
};

const impact: db.ImpactRecord = {
  changeId: EVIL,
  issueId: EVIL,
  projectId: EVIL,
  cone: { note: EVIL },
  coneNodes: 9,
  suspectLinks: 6,
  score: 72.9,
  truncated: false,
  readinessBefore: 95,
  readinessAfter: 70,
  recordCommentId: null,
  createdAt: '2026-12-19T06:02:30Z',
};

describe('SQL adapter', () => {
  it('binds every value and never puts one into the query text', async () => {
    await db.getArtifact(EVIL);
    await db.getArtifactByKey(EVIL);
    await db.listArtifacts(EVIL);
    await db.upsertArtifact(artifact);
    await db.markArtifactDeleted(EVIL, '2026-12-19T06:00:00Z');
    await db.getLink(EVIL);
    await db.listLinksByProject(EVIL);
    await db.listLinksForIssue(EVIL);
    await db.upsertLink(link);
    await db.deleteLink(EVIL);
    await db.insertChange(change);
    await db.getChange(EVIL);
    await db.listChangesByIssue(EVIL);
    await db.listChangesByProject(EVIL, 50);
    await db.markChangeEscalated(EVIL, 2, EVIL, EVIL, '2026-12-19T06:00:00Z');
    nextRows = { affectedRows: 1 } as unknown as unknown[];
    await db.insertEvidence(evidence);
    nextRows = [];
    await db.getEvidence(EVIL);
    await db.findRunByExternalId(EVIL, EVIL);
    await db.listEvidenceForTests([EVIL, 'b']);
    await db.listEvidenceForLinks([EVIL]);
    await db.setEvidenceCovers(EVIL, { [EVIL]: 2 });
    await db.setEvidenceGraphStatus(EVIL, 'accepted', EVIL);
    await db.listEvidenceForGraph(['pending', 'skipped'], 500);
    await db.countEvidenceByGraphStatus();
    await db.upsertImpact(impact);
    await db.getImpact(EVIL);
    await db.setImpactComment(EVIL, EVIL);
    await db.appendAudit({
      auditId: EVIL,
      projectId: EVIL,
      at: '2026-12-19T06:00:00Z',
      actor: EVIL,
      action: 'LINK_ADDED',
      target: EVIL,
      detail: { x: EVIL },
    });
    await db.listAudit(EVIL, { action: EVIL, from: '2026-12-01T00:00:00Z', to: '2026-12-31T00:00:00Z', limit: 10 });

    await db.getArtifacts([EVIL, 'b']);
    await db.getArtifactsByKeys([EVIL, 'b']);
    await db.listProjects();
    await db.getProjectByKey(EVIL);
    await db.listLinksTouchingProject(EVIL);
    await db.setLinkTask(EVIL, EVIL, EVIL, '2026-12-19T06:00:00Z');
    await db.setLinkState(EVIL, { state: 'proven', suspectChangeId: EVIL, provenByEvidenceId: EVIL, provenAt: '2026-12-19T06:00:00Z' }, '2026-12-19T06:00:00Z');
    await db.listChangesForIssues([EVIL]);
    await db.listEvidenceByIds([EVIL]);
    await db.listImpacts([EVIL]);

    expect(prepared.length).toBe(39);
    for (const { query, params } of prepared) {
      expect(query, query).not.toContain(EVIL);
      expect(placeholders(query), query).toBe(params.length);
    }
    // Every string the caller passed arrived as a parameter.
    const bound = prepared.flatMap((p) => p.params).filter((v) => typeof v === 'string' && v.includes(EVIL));
    expect(bound.length).toBeGreaterThan(40);
  });

  it('maps an artifact row to a record', async () => {
    nextRows = [
      {
        issue_id: '10008',
        issue_key: 'VENT-8',
        project_id: '10000',
        project_key: 'VENT',
        kind: 'requirement',
        title: 'REQ: Apnoea alarm delay',
        severity: 1,
        eff_severity: 3,
        content_text: 'apnoea alarm within 30 s',
        content_hash: 'a'.repeat(64),
        revision: 2,
        owner_account_id: null,
        fix_versions: '2.4.0|2.5.0',
        deleted: 0,
        created_at: '2026-12-19 06:00:00',
        updated_at: '2026-12-19 06:02:11',
      },
    ];
    const record = await db.getArtifact('10008');
    expect(record).toEqual({
      issueId: '10008',
      issueKey: 'VENT-8',
      projectId: '10000',
      projectKey: 'VENT',
      kind: 'requirement',
      title: 'REQ: Apnoea alarm delay',
      severity: 1,
      effSeverity: 3,
      contentText: 'apnoea alarm within 30 s',
      contentHash: 'a'.repeat(64),
      revision: 2,
      ownerAccountId: null,
      fixVersions: ['2.4.0', '2.5.0'],
      deleted: false,
      createdAt: '2026-12-19T06:00:00Z',
      updatedAt: '2026-12-19T06:02:11Z',
    });
  });

  it('maps evidence JSON and DECIMAL columns', async () => {
    nextRows = [
      {
        change_id: 'C1',
        issue_id: '10008',
        project_id: '10000',
        cone: '{"nodes":[]}',
        cone_nodes: 9,
        suspect_links: 6,
        score: '72.9',
        truncated: 0,
        readiness_before: 95,
        readiness_after: 70,
        record_comment_id: null,
        created_at: '2026-12-19 06:02:30',
      },
    ];
    const record = await db.getImpact('C1');
    expect(record?.score).toBe(72.9);
    expect(record?.cone).toEqual({ nodes: [] });
    expect(record?.truncated).toBe(false);
  });

  it('writes the audit log with INSERT only', async () => {
    await db.appendAudit({
      auditId: '01JF3N0BBBBBBBBBBBBBBBBBBB',
      projectId: null,
      at: '2026-12-19T06:12:04Z',
      actor: 'app',
      action: 'LINK_STATE_CHANGED',
      target: '10113',
      detail: { from: 'suspect', to: 'proven' },
    });
    expect(prepared).toHaveLength(1);
    expect(prepared[0].query).toMatch(/^INSERT INTO tw_audit /);
    expect(prepared[0].query).not.toMatch(/UPDATE|DELETE|REPLACE/i);
    expect(prepared[0].params).toContain('2026-12-19 06:12:04');
  });

  it('reports a duplicate run as not inserted', async () => {
    nextRows = { affectedRows: 0 } as unknown as unknown[];
    expect(await db.insertEvidence(evidence)).toBe(false);
    nextRows = { affectedRows: 1 } as unknown as unknown[];
    expect(await db.insertEvidence(evidence)).toBe(true);
  });

  it('skips the query for an empty id list', async () => {
    expect(await db.listEvidenceForTests([])).toEqual([]);
    expect(await db.getArtifacts([])).toEqual([]);
    expect(await db.listChangesForIssues([])).toEqual([]);
    expect(await db.listEvidenceByIds([])).toEqual([]);
    expect(await db.listImpacts([])).toEqual([]);
    expect(prepared).toHaveLength(0);
  });

  it('caps LIMIT values as integers', async () => {
    await db.listChangesByProject('p', 10_000);
    expect(prepared[0].query).toContain('LIMIT 200');
    await db.listChangesByProject('p', -5);
    expect(prepared[1].query).toContain('LIMIT 1');
  });
});

describe('gateway errors', () => {
  const gateway = (status: number) => Object.assign(new Error('Unexpected error in Forge SQL API request'), { responseDetails: { status } });

  it('tries a read once more after a 502', async () => {
    failures.push(gateway(502));
    nextRows = [];
    await expect(db.getArtifactByKey('VENT-8')).resolves.toBeUndefined();
    expect(prepared).toHaveLength(2);
  });

  it('gives up on a read after a second gateway error', async () => {
    failures.push(gateway(502), gateway(503));
    await expect(db.getArtifactByKey('VENT-8')).rejects.toThrow('Forge SQL');
    expect(prepared).toHaveLength(2);
  });

  it('does not retry a read on other errors', async () => {
    failures.push(gateway(400));
    await expect(db.getArtifactByKey('VENT-8')).rejects.toThrow('Forge SQL');
    expect(prepared).toHaveLength(1);
  });

  it('never retries a write', async () => {
    failures.push(gateway(502));
    await expect(db.upsertArtifact(artifact)).rejects.toThrow('Forge SQL');
    expect(prepared).toHaveLength(1);
  });
});
