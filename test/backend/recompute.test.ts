// Status: run locally
// The recompute consumer over the in-memory adapters: registration, idempotency, ordering,
// editorial and semantic changes, the impact record, links and evidence.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/adapters/sql', async () => (await import('./fakes')).fakeSql);
vi.mock('../../src/adapters/jira', async () => (await import('./fakes')).fakeJiraModule);
vi.mock('@forge/kvs', async () => (await import('./fakes')).fakeKvsModule);
vi.mock('@forge/events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@forge/events')>()),
  Queue: (await import('./fakes')).FakeQueue,
}));

import { addProject, db, editDescription, jira, kv, queued, resetFakes } from './fakes';
import { appJira, JiraRateLimitError } from '../../src/adapters/jira';
import { jiraLinksOf, recompute } from '../../src/consumers/recompute';
import { coneView, viewerFor } from '../../src/lib/views';
import { recordRuns } from '../../src/webtrigger/benchIngest';

const adf = (text: string) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const at = (iso: string) => vi.setSystemTime(new Date(iso));

async function issue(summary: string, description: string, labels: string[], fixVersion?: string) {
  const project = jira.projects.get('VENT')!;
  return appJira.createIssue({
    project: { id: project.id },
    issuetype: { id: '10011' },
    summary,
    description: adf(description),
    labels,
    ...(fixVersion ? { fixVersions: [{ name: fixVersion }] } : {}),
  });
}

/** dependent → depended-on, written the way the seeder writes it. */
// POST /issueLink makes inwardIssue the source, so the dependent goes first.
const link = (dependent: string, dependedOn: string) => appJira.createIssueLink('Relates', dependent, dependedOn);

const issueEvent = (issueId: string, actorAccountId?: string) => ({
  body: { type: 'issue', issueId, eventType: 'avi:jira:updated:issue', ...(actorAccountId ? { actorAccountId } : {}) },
});

let ids: Record<string, string>;

/** H1 ← C1 ← R1 ← T1: mitigates, implements, verifies. */
async function smallGraph() {
  addProject('VENT', 'VX-200 Ventilator Software');
  const h1 = await issue('HAZ: Undetected apnoea', 'Patient stops breathing.', ['tw-hazard', 'tw-sev-3']);
  const c1 = await issue('CTRL: Apnoea alarm', 'Alarm on apnoea.', ['tw-control']);
  const r1 = await issue('REQ: Apnoea alarm delay', 'The ventilator shall alarm within 20 s of apnoea.', ['tw-requirement'], '2.4.0');
  const t1 = await issue('TEST: Apnoea alarm timing', 'Measure the alarm delay.', ['tw-test']);
  await link(c1.key, h1.key);
  await link(r1.key, c1.key);
  await link(t1.key, r1.key);
  ids = { H1: h1.id, C1: c1.id, R1: r1.id, T1: t1.id };
  for (const id of Object.values(ids)) await recompute(issueEvent(id));
  queued.length = 0;
}

const linkBetween = (from: string, to: string) => [...db.links.values()].find((l) => l.fromIssueId === ids[from] && l.toIssueId === ids[to])!;
const actions = () => db.audit.map((a) => a.action);

beforeEach(() => {
  resetFakes();
  vi.useFakeTimers({ toFake: ['Date'] });
  at('2026-12-19T05:00:00Z');
});
afterEach(() => vi.useRealTimers());

describe('recompute: issue events', () => {
  it('registers each item once at revision 1 and records a baseline for each design link', async () => {
    await smallGraph();
    expect([...db.artifacts.values()].map((a) => [a.kind, a.revision])).toEqual([
      ['hazard', 1],
      ['control', 1],
      ['requirement', 1],
      ['test', 1],
    ]);
    expect(actions().filter((a) => a === 'ARTIFACT_REGISTERED')).toHaveLength(4);
    expect([...db.links.values()].map((l) => l.linkType).sort()).toEqual(['implements', 'mitigates', 'verifies']);
    expect([...db.evidence.values()].map((e) => e.kind)).toEqual(['baseline', 'baseline']);
    expect(linkBetween('R1', 'C1').state).toBe('proven');
    expect(linkBetween('T1', 'R1').state).toBe('unproven');
    // The hazard's severity reaches the items that depend on it.
    expect(db.artifacts.get(ids.T1)!.effSeverity).toBe(3);
  });

  it('records one change when the same event arrives twice', async () => {
    await smallGraph();
    at('2026-12-19T06:02:11Z');
    editDescription('VENT-3', 'within 20 s', 'within 30 s', 'marco');
    await recompute(issueEvent(ids.R1, 'marco'));
    await recompute(issueEvent(ids.R1, 'marco'));
    expect([...db.changes.values()]).toHaveLength(1);
    expect(db.artifacts.get(ids.R1)!.revision).toBe(2);
    expect(jira.comments).toHaveLength(1);
  });

  it('changes nothing when an older event arrives after a newer one', async () => {
    await smallGraph();
    at('2026-12-19T06:02:11Z');
    editDescription('VENT-3', 'within 20 s', 'within 30 s', 'marco');
    at('2026-12-19T06:03:00Z');
    editDescription('VENT-3', 'within 30 s', 'within 25 s', 'marco');
    await recompute(issueEvent(ids.R1, 'marco')); // the newer event: sees 25 s
    const before = JSON.stringify([...db.changes.values()]);
    await recompute(issueEvent(ids.R1, 'marco')); // the older event, late
    expect(JSON.stringify([...db.changes.values()])).toBe(before);
    expect([...db.changes.values()].map((c) => c.reasons)).toEqual([[{ rule: 'NUMBER', before: '20', after: '25' }]]);
  });

  it('stores an editorial change without a new revision, impact or comment', async () => {
    await smallGraph();
    editDescription('VENT-3', 'The ventilator', 'The ventillator', 'marco');
    await recompute(issueEvent(ids.R1, 'marco'));
    const [change] = [...db.changes.values()];
    expect(change).toMatchObject({ classification: 'editorial', fromRevision: 1, toRevision: 1, actorAccountId: 'marco' });
    expect(db.artifacts.get(ids.R1)!.revision).toBe(1);
    expect(db.impacts.size).toBe(0);
    expect(jira.comments).toHaveLength(0);
    expect(actions()).toContain('CHANGE_EDITORIAL');
    expect(linkBetween('R1', 'C1').state).toBe('proven');
  });

  it('on a semantic change raises the revision, makes touching links suspect, stores the impact and posts the record once', async () => {
    await smallGraph();
    at('2026-12-19T06:02:11Z');
    editDescription('VENT-3', 'within 20 s', 'within 30 s', 'marco');
    await recompute(issueEvent(ids.R1, 'marco'));
    const [change] = [...db.changes.values()];
    expect(change).toMatchObject({ classification: 'semantic', fromRevision: 1, toRevision: 2, createdAt: '2026-12-19T06:02:11Z' });
    expect(linkBetween('R1', 'C1')).toMatchObject({ state: 'suspect', suspectChangeId: change.changeId });
    expect(linkBetween('C1', 'H1').state).toBe('proven');
    const impact = db.impacts.get(change.changeId)!;
    // Release 2.4.0: R1→C1, T1→R1 and C1→H1 are the units; T1→R1 has no run yet.
    expect(impact).toMatchObject({ suspectLinks: 1, readinessBefore: 66, readinessAfter: 33, coneNodes: 3 });
    expect(impact.recordCommentId).toBe(jira.comments[0].id);
    expect(JSON.stringify(jira.comments[0].body)).toContain('Change impact record for VENT-3');
    expect(actions()).toEqual(expect.arrayContaining(['CHANGE_SEMANTIC', 'LINK_STATE_CHANGED', 'IMPACT_RECORD_POSTED']));
    expect(kv.has(`pending:${ids.R1}`)).toBe(false);
  });

  it('posts no record when the setting is off', async () => {
    await smallGraph();
    kv.set('settings', { postImpactRecord: false });
    editDescription('VENT-3', 'within 20 s', 'within 30 s', 'marco');
    await recompute(issueEvent(ids.R1, 'marco'));
    expect(db.impacts.size).toBe(1);
    expect(jira.comments).toHaveLength(0);
  });

  it('takes the change author from the changelog when the event names nobody', async () => {
    await smallGraph();
    editDescription('VENT-3', 'within 20 s', 'within 30 s', 'marco');
    await recompute(issueEvent(ids.R1));
    expect([...db.changes.values()][0].actorAccountId).toBe('marco');
  });

  it('marks an issue deleted in Jira as deleted and removes its links', async () => {
    await smallGraph();
    jira.issues.delete(ids.T1);
    await recompute({ body: { type: 'issue', issueId: ids.T1, eventType: 'avi:jira:deleted:issue' } });
    expect(db.artifacts.get(ids.T1)!.deleted).toBe(true);
    expect([...db.links.values()].some((l) => l.fromIssueId === ids.T1)).toBe(false);
    expect(actions()).toContain('LINK_REMOVED');
  });

  it('treats removing the kind label like a deletion', async () => {
    await smallGraph();
    jira.issues.get(ids.T1)!.labels = [];
    await recompute(issueEvent(ids.T1));
    expect(db.artifacts.get(ids.T1)!.deleted).toBe(true);
    expect(db.links.size).toBe(2);
  });

  it('hands a Jira rate limit back to the queue', async () => {
    await smallGraph();
    jira.failWith = new JiraRateLimitError(40);
    const result = await recompute(issueEvent(ids.R1));
    expect(JSON.parse(JSON.stringify(result))).toMatchObject({ _retry: true, retryOptions: { retryAfter: 40 } });
  });
});

describe('recompute: link events', () => {
  it('adds a link with a baseline, then removes it when Jira no longer has it', async () => {
    await smallGraph();
    const r2 = await issue('REQ: Alarm volume', 'The alarm shall be audible.', ['tw-requirement'], '2.4.0');
    await recompute(issueEvent(r2.id));
    await link(r2.key, 'VENT-2'); // R2 implements C1
    const jiraLink = [...jira.links.values()].at(-1)!;
    const event = { type: 'link', linkId: jiraLink.id, sourceIssueId: r2.id, destinationIssueId: ids.C1, eventType: 'avi:jira:created:issuelink' };
    await recompute({ body: event });
    expect(db.links.get(jiraLink.id)).toMatchObject({ linkType: 'implements', fromIssueId: r2.id, toIssueId: ids.C1, state: 'proven' });
    expect([...db.evidence.values()].filter((e) => e.linkId === jiraLink.id).map((e) => e.kind)).toEqual(['baseline']);
    await recompute({ body: event }); // a replay adds nothing
    expect([...db.evidence.values()].filter((e) => e.linkId === jiraLink.id)).toHaveLength(1);

    jira.links.delete(jiraLink.id);
    await recompute({ body: { ...event, eventType: 'avi:jira:deleted:issuelink' } });
    expect(db.links.has(jiraLink.id)).toBe(false);
    expect(actions().filter((a) => a === 'LINK_REMOVED')).toHaveLength(1);
  });
});

describe('recompute: links re-created after a change', () => {
  const linkEvent = (linkId: string, source: string, destination: string, eventType: string) => ({
    body: { type: 'link', linkId, sourceIssueId: source, destinationIssueId: destination, eventType },
  });
  async function recreate(from: string, to: string, fromKey: string, toKey: string) {
    const old = linkBetween(from, to);
    jira.links.delete(old.linkId);
    await recompute(linkEvent(old.linkId, ids[from], ids[to], 'avi:jira:deleted:issuelink'));
    await link(fromKey, toKey);
    const fresh = [...jira.links.values()].at(-1)!;
    await recompute(linkEvent(fresh.id, ids[from], ids[to], 'avi:jira:created:issuelink'));
    return fresh.id;
  }
  const run = (testIssueId: string, testKey: string, externalRunId: string, runAt: string) =>
    recordRuns([
      { projectId: '10000', testIssueId, testKey, source: 'bench', reportUrl: null, summary: 'ok', actorAccountId: null, result: 'pass', externalRunId, runAt },
    ]);
  const drain = async () => {
    for (const e of queued.splice(0).filter((q) => q.queue === 'tw-recompute')) await recompute({ body: e.body });
  };

  it('re-proves nothing: the design link gets no baseline, and a re-run of the unchanged test covers the old text', async () => {
    await smallGraph();
    at('2026-12-19T06:02:11Z');
    editDescription('VENT-3', 'within 20 s', 'within 30 s', 'marco');
    await recompute(issueEvent(ids.R1, 'marco'));

    at('2026-12-19T06:05:00Z');
    const design = await recreate('R1', 'C1', 'VENT-3', 'VENT-2');
    expect(db.links.get(design)).toMatchObject({ linkType: 'implements', state: 'unproven' });
    expect([...db.evidence.values()].filter((e) => e.linkId === design)).toHaveLength(0);

    const test = await recreate('T1', 'R1', 'VENT-4', 'VENT-3');
    at('2026-12-19T06:10:00Z');
    const [rerun] = await run(ids.T1, 'VENT-4', 'rerun', '2026-12-19T06:09:00Z');
    await drain();
    expect(db.evidence.get(rerun.evidenceId)!.covers).toEqual({ [ids.T1]: 1, [ids.R1]: 1 });
    expect(db.links.get(test)!.state).not.toBe('proven');
  });

  it('still proves a link to a test written after the change, and still baselines links between unchanged items', async () => {
    await smallGraph();
    at('2026-12-19T06:02:11Z');
    editDescription('VENT-3', 'within 20 s', 'within 30 s', 'marco');
    await recompute(issueEvent(ids.R1, 'marco'));
    at('2026-12-19T06:05:00Z');
    const t2 = await issue('TEST: Alarm at 30 s', 'Measure the alarm against the 30 s limit.', ['tw-test']);
    await recompute(issueEvent(t2.id));
    ids.T2 = t2.id;
    await link(t2.key, 'VENT-3');
    const fresh = [...jira.links.values()].at(-1)!;
    await recompute(linkEvent(fresh.id, t2.id, ids.R1, 'avi:jira:created:issuelink'));
    at('2026-12-19T06:10:00Z');
    const [first] = await run(t2.id, t2.key, 'first', '2026-12-19T06:09:00Z');
    await drain();
    expect(db.evidence.get(first.evidenceId)!.covers).toEqual({ [t2.id]: 1, [ids.R1]: 2 });
    expect(db.links.get(fresh.id)!.state).toBe('proven');

    const design = await recreate('C1', 'H1', 'VENT-2', 'VENT-1');
    expect(db.links.get(design)!.state).toBe('proven');
  });
});

describe('recompute: evidence events', () => {
  it('stamps the revisions the test was written for: only a run after the test is updated re-proves the link', async () => {
    await smallGraph();
    at('2026-12-19T06:02:11Z');
    editDescription('VENT-3', 'within 20 s', 'within 30 s', 'marco');
    await recompute(issueEvent(ids.R1, 'marco'));
    at('2026-12-19T06:15:00Z');
    const base = { projectId: '10000', testIssueId: ids.T1, testKey: 'VENT-4', source: 'bench' as const, reportUrl: null, summary: 'ok', actorAccountId: null };
    const [early, rerun] = await recordRuns([
      { ...base, result: 'pass', externalRunId: 'early', runAt: '2026-12-19T06:00:00Z' },
      { ...base, result: 'pass', externalRunId: 'rerun', runAt: '2026-12-19T06:12:00Z' },
    ]);
    for (const e of queued.splice(0).filter((q) => q.queue === 'tw-recompute')) await recompute({ body: e.body });
    // A late report and a re-run of the unchanged test both cover the text the test was written for.
    expect(db.evidence.get(early.evidenceId)!.covers).toEqual({ [ids.T1]: 1, [ids.R1]: 1 });
    expect(db.evidence.get(rerun.evidenceId)!.covers).toEqual({ [ids.T1]: 1, [ids.R1]: 1 });
    expect(linkBetween('T1', 'R1')).toMatchObject({ state: 'suspect' });

    // The tester updates the test for the new limit; the next run covers revision 2 of both.
    at('2026-12-19T06:20:00Z');
    editDescription('VENT-4', 'Measure the alarm delay.', 'Measure the alarm delay against the 30 s limit.', 'tess');
    await recompute(issueEvent(ids.T1, 'tess'));
    at('2026-12-19T06:25:00Z');
    const [updated] = await recordRuns([{ ...base, result: 'pass', externalRunId: 'updated', runAt: '2026-12-19T06:24:00Z' }]);
    for (const e of queued.splice(0).filter((q) => q.queue === 'tw-recompute')) await recompute({ body: e.body });
    expect(db.evidence.get(updated.evidenceId)!.covers).toEqual({ [ids.T1]: 2, [ids.R1]: 2 });
    expect(linkBetween('T1', 'R1')).toMatchObject({ state: 'proven', provenByEvidenceId: updated.evidenceId });
    expect(db.audit.filter((a) => a.action === 'LINK_STATE_CHANGED').at(-1)!.detail).toMatchObject({ to: 'proven', evidenceId: updated.evidenceId });
  });

  it('keeps covers the bench declared and adds only the test: a run for the old text does not re-prove the link', async () => {
    await smallGraph();
    at('2026-12-19T06:02:11Z');
    editDescription('VENT-3', 'within 20 s', 'within 30 s', 'marco');
    await recompute(issueEvent(ids.R1, 'marco'));
    at('2026-12-19T06:15:00Z');
    const base = { projectId: '10000', testIssueId: ids.T1, testKey: 'VENT-4', source: 'bench' as const, reportUrl: null, summary: 'ok', actorAccountId: null };
    const [old] = await recordRuns([{ ...base, result: 'pass', externalRunId: 'old-firmware', runAt: '2026-12-19T06:12:00Z', covers: { [ids.R1]: 1 } }]);
    for (const e of queued.splice(0).filter((q) => q.queue === 'tw-recompute')) await recompute({ body: e.body });
    expect(db.evidence.get(old.evidenceId)!.covers).toEqual({ [ids.T1]: 1, [ids.R1]: 1 });
    expect(linkBetween('T1', 'R1')).toMatchObject({ state: 'suspect' });

    const [fresh] = await recordRuns([{ ...base, result: 'pass', externalRunId: 'new-firmware', runAt: '2026-12-19T06:13:00Z', covers: { [ids.R1]: 2 } }]);
    for (const e of queued.splice(0).filter((q) => q.queue === 'tw-recompute')) await recompute({ body: e.body });
    expect(db.evidence.get(fresh.evidenceId)!.covers).toEqual({ [ids.T1]: 1, [ids.R1]: 2 });
    expect(linkBetween('T1', 'R1')).toMatchObject({ state: 'proven', provenByEvidenceId: fresh.evidenceId });
  });

  it('queues a graph sync for a run waiting to be published', async () => {
    await smallGraph();
    kv.set('graph:connection', { connectionId: 'c', connectedAt: '2026-12-19T05:00:00Z' });
    kv.set('settings', { graphPublishProjects: ['10000'] });
    await recordRuns([
      { projectId: '10000', testIssueId: ids.T1, testKey: 'VENT-4', result: 'pass', source: 'bench', externalRunId: 'r', reportUrl: null, summary: '', runAt: '2026-12-19T05:00:00Z', actorAccountId: null },
    ]);
    const event = queued.splice(0).find((q) => q.queue === 'tw-recompute')!;
    await recompute({ body: event.body });
    expect(queued.map((q) => [q.queue, q.body])).toEqual([['tw-graph-sync', { type: 'evidence' }]]);
  });
});

describe('recompute: resync', () => {
  it('pages 100 issues per event and queues the next page', async () => {
    addProject('VENT', 'VX-200 Ventilator Software');
    for (let i = 0; i < 101; i++) await issue(`TEST ${i}`, 'x', ['tw-test']);
    await recompute({ body: { type: 'resync', projectId: '10000' } });
    expect(db.artifacts.size).toBe(100);
    expect(queued.map((q) => q.body)).toEqual([{ type: 'resync', projectId: '10000', nextPageToken: '100' }]);
    await recompute({ body: queued.shift()!.body });
    expect(db.artifacts.size).toBe(101);
    expect(queued).toHaveLength(0);
  });
});

describe('Jira link ends', () => {
  it('reads the source from Jira issue JSON: the source lists the other end as outwardIssue', () => {
    const issue = {
      id: '1',
      key: 'A-1',
      fields: { issuelinks: [{ id: '7', outwardIssue: { id: '2' } }, { id: '8', inwardIssue: { id: '3' } }, { id: '9' }] },
    };
    expect(jiraLinksOf(issue)).toEqual([
      { id: '7', sourceIssueId: '1', destinationIssueId: '2' },
      { id: '8', sourceIssueId: '3', destinationIssueId: '1' },
    ]);
  });
});

describe('cone size', () => {
  it('stores how many items the walks reached when the cone is cut at 300, and the view counts the origin', async () => {
    await smallGraph();
    for (let i = 0; i < 301; i++) {
      const t = await issue(`TEST: case ${i}`, 'Measure.', ['tw-test']);
      await link(t.key, 'VENT-3');
    }
    await recompute({ body: { type: 'resync', projectId: '10000' } });
    while (queued.length) await recompute({ body: queued.shift()!.body });
    at('2026-12-19T06:02:11Z');
    await recompute(issueEvent(editDescription('VENT-3', 'within 20 s', 'within 30 s', 'marco'), 'marco'));
    const impact = [...db.impacts.values()][0];
    // Up: C1, H1. Down: T1 and the 301 new tests. 304 reached, 300 kept.
    expect([impact.truncated, impact.coneNodes, (impact.cone as any).totalNodes, (impact.cone as any).nodes.length]).toEqual([true, 304, 304, 300]);
    const view = coneView(impact, await viewerFor([...db.artifacts.values()], 'https://example.atlassian.net'), new Map());
    expect([view.nodes.length, view.totalNodes]).toEqual([301, 305]);
  });
});
