// Status: run locally
// Resolvers through the real Resolver definitions over the in-memory adapters.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/adapters/sql', async () => (await import('./fakes')).fakeSql);
vi.mock('../../src/adapters/jira', async () => (await import('./fakes')).fakeJiraModule);
vi.mock('@forge/kvs', async () => (await import('./fakes')).fakeKvsModule);
vi.mock('@forge/events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@forge/events')>()),
  Queue: (await import('./fakes')).FakeQueue,
}));
const twg = vi.hoisted(() => ({ requestTeamworkGraph: vi.fn() }));
vi.mock('@forge/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@forge/api')>()),
  default: { asUser: () => ({ requestTeamworkGraph: twg.requestTeamworkGraph }), asApp: () => ({}) },
  webTrigger: { getUrl: async () => 'https://example.atlassian.net/x1/bench' },
}));

import { addProject, appJira, db, drain, editDescription, issueByKey, jira, kv, queued, resetFakes } from './fakes';
import { resolver } from '../../src/resolvers';
import { recompute } from '../../src/consumers/recompute';
import { requestSeed } from '../../src/seed/seeder';
import type { ResolverName } from '../../src/shared/types';

const names = JSON.parse(readFileSync(new URL('../../names.json', import.meta.url), 'utf8'));

async function call(name: ResolverName, payload: Record<string, unknown> = {}, accountId = jira.currentUser): Promise<any> {
  jira.currentUser = accountId;
  return resolver({ call: { functionKey: name, payload }, context: { cloudId: 'cloud-1' } } as never, { principal: { accountId } } as never);
}

async function seedVx200() {
  await requestSeed({ mode: 'new', accountId: 'priya' });
  await drain({ recompute });
}

async function changeR1() {
  vi.setSystemTime(new Date('2026-12-19T06:02:11Z'));
  const issueId = editDescription('VENT-8', 'within 20 s', 'within 30 s', 'marco');
  queued.push({ queue: 'tw-recompute', body: { type: 'issue', issueId, eventType: 'avi:jira:updated:issue', actorAccountId: 'marco' } });
  await drain({ recompute });
}

const SAMPLE_PAYLOADS: Partial<Record<ResolverName, Record<string, unknown>>> = {
  getPanel: { issueKey: 'VENT-8' },
  getCone: { changeId: 'x' },
  listChanges: { projectKey: 'VENT' },
  escalateChange: { changeId: 'x', reason: 'A reason long enough' },
  attestLink: { linkId: '20001', note: 'Checked' },
  getReadiness: { projectKey: 'VENT' },
  getPlan: { projectKey: 'VENT' },
  createTasks: { projectKey: 'VENT' },
  getTeamContext: { projectKey: 'VENT' },
  seedDemo: { mode: 'new' },
  reindexProject: { projectKey: 'VENT' },
  simulateBenchRun: { testKey: 'VENT-15', result: 'pass' },
  saveSettings: { settings: {} },
  exportAudit: { projectKey: 'VENT' },
  listAudit: { projectKey: 'VENT' },
  listVersions: { projectKey: 'VENT' },
  listTraceLinks: { projectKey: 'VENT' },
};

beforeEach(() => {
  resetFakes();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-19T05:00:00Z'));
  kv.set('schema:version', 6);
  twg.requestTeamworkGraph.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('every resolver', () => {
  it('answers SETUP_PENDING before the schema exists', async () => {
    kv.delete('schema:version');
    for (const name of names.resolvers as ResolverName[]) {
      expect(await call(name, SAMPLE_PAYLOADS[name]), name).toEqual({ ok: false, error: { code: 'SETUP_PENDING', message: expect.any(String) } });
    }
  });

  it('returns an envelope, never a throw, when SQL fails', async () => {
    await seedVx200();
    db.failWith = new Error('Forge SQL did not answer within 5 seconds');
    for (const name of names.resolvers as ResolverName[]) {
      const result = await call(name, SAMPLE_PAYLOADS[name]);
      expect(typeof result.ok, name).toBe('boolean');
      if (!result.ok) expect(names.errorCodes, name).toContain(result.error.code);
      expect(JSON.stringify(result), name).not.toContain('5 seconds'); // no internal detail leaks
    }
  });

  it('returns an envelope, never a throw, when Jira fails', async () => {
    await seedVx200();
    jira.failWith = new Error('socket hang up');
    for (const name of names.resolvers as ResolverName[]) {
      const result = await call(name, SAMPLE_PAYLOADS[name]);
      expect(typeof result.ok, name).toBe('boolean');
      if (!result.ok) expect(names.errorCodes, name).toContain(result.error.code);
    }
  });
});

describe('panel resolvers', () => {
  it('getPanel answers NOT_TRACE_ITEM for an issue without a kind, and NOT_FOUND for no issue', async () => {
    addProject('OTH', 'Other');
    await appJira.createIssue({ project: { key: 'OTH' }, issuetype: { name: 'Task' }, summary: 'Plain task', labels: [] });
    expect(await call('getPanel', { issueKey: 'OTH-1' })).toMatchObject({ ok: false, error: { code: 'NOT_TRACE_ITEM' } });
    expect(await call('getPanel', { issueKey: 'OTH-9' })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('getPanel shows a labelled issue that is not registered yet as pending and queues one recompute', async () => {
    addProject('OTH', 'Other');
    await appJira.createIssue({ project: { key: 'OTH' }, issuetype: { name: 'Task' }, summary: 'New requirement', labels: ['tw-requirement'] });
    const first = await call('getPanel', { issueKey: 'OTH-1' });
    expect(first.data).toMatchObject({ pending: true, total: 0, item: { issueKey: 'OTH-1', kind: 'requirement', revision: 1 } });
    await call('getPanel', { issueKey: 'OTH-1' });
    expect(queued.map((q) => q.body)).toEqual([{ type: 'issue', issueId: '10001', eventType: 'tracewright:panel' }]);
    await drain({ recompute });
    expect((await call('getPanel', { issueKey: 'OTH-1' })).data.pending).toBe(false);
  });

  it('getPanel redacts the items the user cannot see', async () => {
    await seedVx200();
    jira.hidden.set('marco', new Set(['VENT-4'])); // C1
    const res = await call('getPanel', { issueKey: 'VENT-8' }, 'marco');
    expect(res.ok).toBe(true);
    const ends = res.data.links.flatMap((l: any) => [l.from, l.to]);
    expect(ends.filter((r: any) => r.redacted)).toHaveLength(1);
    expect(JSON.stringify(res.data)).not.toContain('VENT-4');
    expect(res.data).toMatchObject({ proven: 6, total: 6, pending: false, item: { issueKey: 'VENT-8', revision: 1, effSeverity: 3 } });
  });

  it('getPanel shows the cone of the latest semantic change while links are suspect', async () => {
    await seedVx200();
    await changeR1();
    const res = await call('getPanel', { issueKey: 'VENT-8' });
    expect(res.data.latestChange).toMatchObject({ classification: 'semantic', fromRevision: 1, toRevision: 2, actor: 'Marco Rossi' });
    expect(res.data.cone.nodes).toHaveLength(10); // the origin first, then 9 nodes
    expect(res.data.cone.nodes[0]).toMatchObject({ ring: 0, ref: { issueKey: 'VENT-8' } });
    expect(res.data.cone.score).toBe(72.9);
    expect(res.data.links.filter((l: any) => l.state === 'suspect')).toHaveLength(6);
  });

  it('attestLink refuses the author of the change and writes no evidence', async () => {
    await seedVx200();
    await changeR1();
    const link = [...db.links.values()].find((l) => l.fromIssueId === issueByKey('VENT-8')!.id && l.linkType === 'implements')!;
    const before = db.evidence.size;
    const res = await call('attestLink', { linkId: link.linkId, note: 'Still holds' }, 'marco');
    expect(res).toMatchObject({ ok: false, error: { code: 'INDEPENDENCE_VIOLATION' } });
    expect(db.evidence.size).toBe(before);
  });

  it('attestLink refuses a test link: only a passing run proves it', async () => {
    await seedVx200();
    await changeR1();
    const link = [...db.links.values()].find((l) => l.toIssueId === issueByKey('VENT-8')!.id && l.linkType === 'verifies')!;
    const before = db.evidence.size;
    const res = await call('attestLink', { linkId: link.linkId, note: 'Looks fine' }, 'priya');
    expect(res).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    expect(res.error.message).toMatch(/is a test link\. Only a passing run of VENT-\d+ proves it\.$/);
    expect(db.evidence.size).toBe(before);
  });

  it('attestLink refuses the author of an earlier change even after someone else edits the item again', async () => {
    await seedVx200();
    await changeR1();
    vi.setSystemTime(new Date('2026-12-19T06:04:00Z'));
    const issueId = editDescription('VENT-8', 'last detected breath', 'last sensed breath', 'lee');
    queued.push({ queue: 'tw-recompute', body: { type: 'issue', issueId, eventType: 'avi:jira:updated:issue', actorAccountId: 'lee' } });
    await drain({ recompute });
    const link = [...db.links.values()].find((l) => l.fromIssueId === issueByKey('VENT-8')!.id && l.linkType === 'implements')!;
    expect(await call('attestLink', { linkId: link.linkId, note: 'Still holds' }, 'marco')).toMatchObject({ ok: false, error: { code: 'INDEPENDENCE_VIOLATION' } });
    expect(await call('attestLink', { linkId: link.linkId, note: 'Still holds' }, 'priya')).toMatchObject({ ok: true, data: { state: 'proven' } });
  });

  it('attestLink needs edit permission and a note', async () => {
    await seedVx200();
    const link = [...db.links.values()][0];
    jira.permissions.set('guest', new Set());
    expect(await call('attestLink', { linkId: link.linkId, note: 'ok' }, 'guest')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await call('attestLink', { linkId: link.linkId, note: '  ' })).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });

  it('escalateChange raises an editorial change and queues the recompute that builds its cone', async () => {
    await seedVx200();
    const issueId = editDescription('VENT-13', 'adjustible', 'adjustable', 'marco');
    queued.push({ queue: 'tw-recompute', body: { type: 'issue', issueId, eventType: 'avi:jira:updated:issue', actorAccountId: 'marco' } });
    await drain({ recompute });
    const change = [...db.changes.values()][0];
    expect(change.classification).toBe('editorial');
    expect(await call('escalateChange', { changeId: change.changeId, reason: 'short' })).toMatchObject({ error: { code: 'VALIDATION' } });
    const res = await call('escalateChange', { changeId: change.changeId, reason: 'Adjustable is a different requirement here.' });
    expect(res.data).toMatchObject({ classification: 'semantic', fromRevision: 1, toRevision: 2, escalated: { reason: 'Adjustable is a different requirement here.' } });
    await drain({ recompute });
    expect(db.artifacts.get(issueId)!.revision).toBe(2);
    expect(db.impacts.has(change.changeId)).toBe(true);
    expect(await call('escalateChange', { changeId: change.changeId, reason: 'Once more, please.' })).toMatchObject({ error: { code: 'VALIDATION' } });
  });
});

describe('release resolvers', () => {
  it('getReadiness counts hidden items and redacts them', async () => {
    await seedVx200();
    await changeR1();
    jira.hidden.set('marco', new Set(['VENT-15']));
    const res = await call('getReadiness', { projectKey: 'VENT', fixVersion: '2.4.0' }, 'marco');
    expect(res.data).toMatchObject({ percent: 70, gate: 'not-ready', hiddenCount: 1 });
    expect(res.data.blockers).toHaveLength(6);
    expect(res.data.blockers.filter((b: any) => b.from.redacted)).toHaveLength(1);
    // Seeded items are reported by the app, so the owner rule falls through to the project lead.
    expect(res.data.blockers.map((b: any) => b.owner)).toEqual(Array(6).fill({ accountId: 'priya', displayName: 'Priya Shah' }));
  });

  it('listTraceLinks lists every link in the readiness scope, proven ones with their evidence, hidden ends redacted', async () => {
    await seedVx200();
    await changeR1();
    jira.hidden.set('marco', new Set(['VENT-15']));
    const readiness = (await call('getReadiness', { projectKey: 'VENT', fixVersion: '2.4.0' }, 'marco')).data;
    const res = await call('listTraceLinks', { projectKey: 'VENT', fixVersion: '2.4.0' }, 'marco');
    expect(res.ok).toBe(true);
    const links: any[] = res.data;
    const count = (state: string) => links.filter((l) => l.state === state).length;
    // The readiness counts come from the stored states; the matrix must hold exactly those link units.
    const { counts, gaps } = readiness;
    expect(links).toHaveLength(counts.units - gaps.length);
    expect([count('proven'), count('suspect'), count('failed'), count('unproven')]).toEqual([
      counts.proven,
      counts.suspect,
      counts.failed,
      counts.unproven - gaps.length,
    ]);
    expect(count('proven')).toBeGreaterThan(0);
    expect(new Set(links.map((l) => l.linkId)).size).toBe(links.length);
    const visible = links.filter((l) => !l.from.redacted && !l.to.redacted);
    expect(links.filter((l) => l.from.redacted || l.to.redacted)).toHaveLength(1);
    expect(visible.filter((l) => l.state === 'proven').every((l) => l.provenBy?.at)).toBe(true);
    expect(JSON.stringify(links)).not.toContain('VENT-15');
    // A project Tracewright does not track has no links rather than an error.
    addProject('OTH', 'Other');
    expect(await call('listTraceLinks', { projectKey: 'OTH' })).toEqual({ ok: true, data: [] });
  });

  it('createTasks makes 6 tasks, then skips all 6 on a second call', async () => {
    await seedVx200();
    await changeR1();
    const first = await call('createTasks', { projectKey: 'VENT', fixVersion: '2.4.0' });
    expect(first.data.created).toHaveLength(6);
    expect(first.data.skipped).toBe(0);
    const second = await call('createTasks', { projectKey: 'VENT', fixVersion: '2.4.0' });
    expect(second.data).toEqual({ created: [], skipped: 6 });
    const task = issueByKey(first.data.created[0].taskKey)!;
    expect(task.labels).toEqual(['tracewright-reverify']);
    const plan = await call('getPlan', { projectKey: 'VENT', fixVersion: '2.4.0' });
    expect(plan.data.every((p: any) => p.taskKey)).toBe(true);
  });

  it('getTeamContext reports a graph failure as a status and caches it', async () => {
    await seedVx200();
    twg.requestTeamworkGraph.mockRejectedValue(new Error('graph down'));
    const res = await call('getTeamContext', { projectKey: 'VENT' });
    expect(res).toMatchObject({ ok: true, data: { status: 'unavailable' } });
    await call('getTeamContext', { projectKey: 'VENT' });
    expect(twg.requestTeamworkGraph).toHaveBeenCalledTimes(1);
  });
});

describe('setup resolvers', () => {
  it('rotateBenchToken returns the token once and keeps only its hash', async () => {
    const res = await call('rotateBenchToken');
    expect(res.data.url).toBe('https://example.atlassian.net/x1/bench');
    expect(kv.get('bench:tokenHash')).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify([...kv.values()])).not.toContain(res.data.token);
  });

  it('setup actions need a Jira admin', async () => {
    expect(await call('rotateBenchToken', {}, 'marco')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await call('getSetup', {}, 'marco')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('saveSettings validates the shape and audits the change', async () => {
    expect(await call('saveSettings', { settings: { independenceRule: 'yes' } })).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    const current = (await call('getSetup')).data.settings;
    const res = await call('saveSettings', { settings: { ...current, independenceRule: false } });
    expect(res.data.independenceRule).toBe(false);
    expect(db.audit.map((a) => a.action)).toContain('SETTINGS_CHANGED');
  });

  it('saveSettings refuses a mapping label that is empty, has a space or is used twice, and tidies issue types', async () => {
    const current = (await call('getSetup')).data.settings;
    const save = (patch: Record<string, unknown>) => call('saveSettings', { settings: { ...current, ...patch } });
    const refused = async (patch: Record<string, unknown>, message: RegExp) =>
      expect((await save(patch)).error).toMatchObject({ code: 'VALIDATION', message: expect.stringMatching(message) });
    await refused({ kindLabels: { ...current.kindLabels, hazard: 'tw hazard' } }, /hazard label must be one label without spaces/);
    await refused({ kindLabels: { ...current.kindLabels, hazard: '  ' } }, /hazard label is empty/);
    await refused({ kindLabels: { ...current.kindLabels, hazard: 'tw-requirement' } }, /its own label/);
    // Labels are matched ignoring case, so a label that differs only in case is the same label.
    await refused({ kindLabels: { ...current.kindLabels, hazard: 'TW-Requirement' } }, /its own label/);
    await refused({ severityLabels: { ...current.severityLabels, '2': 'tw-sev-1' } }, /its own label/);
    expect(db.audit.filter((a) => a.action === 'SETTINGS_CHANGED')).toHaveLength(0);

    const res = await save({
      kindLabels: { ...current.kindLabels, requirement: ' sw-req ' },
      kindIssueTypes: { ...current.kindIssueTypes, test: [' Test Case ', '', '  ', 'Test'], control: [] },
    });
    expect(res.data.kindLabels.requirement).toBe('sw-req');
    expect(res.data.kindIssueTypes).toMatchObject({ test: ['Test Case', 'Test'], control: [] });
    expect(db.audit.find((a) => a.action === 'SETTINGS_CHANGED')!.detail).toEqual({ changed: ['kindLabels', 'kindIssueTypes'] });
  });

  it('simulateBenchRun records a simulated run by the user through the bench code path', async () => {
    await seedVx200();
    const res = await call('simulateBenchRun', { testKey: 'VENT-15', result: 'fail', summary: 'Alarm late' });
    expect(db.evidence.get(res.data.evidenceId)).toMatchObject({ source: 'simulated', actorAccountId: 'priya', result: 'fail', kind: 'run' });
    expect(await call('simulateBenchRun', { testKey: 'VENT-8', result: 'pass' })).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });

  it('a run after the change author edited the test does not re-prove the item while the independence rule is on', async () => {
    await seedVx200();
    await changeR1();
    const editTest = (from: string, to: string, at: string) => {
      vi.setSystemTime(new Date(at));
      const issueId = editDescription('VENT-15', from, to, 'marco');
      queued.push({ queue: 'tw-recompute', body: { type: 'issue', issueId, eventType: 'avi:jira:updated:issue', actorAccountId: 'marco' } });
    };
    const link = () => [...db.links.values()].find((l) => l.fromIssueId === issueByKey('VENT-15')!.id && l.toIssueId === issueByKey('VENT-8')!.id)!;
    editTest('measure time', 'measure the time', '2026-12-19T06:04:00Z');
    await drain({ recompute });
    vi.setSystemTime(new Date('2026-12-19T06:06:00Z'));
    // A run that names no revision (as most CI does), so recompute stamps the text the test was written for.
    await call('simulateBenchRun', { testKey: 'VENT-15', result: 'pass', tested: 'written' });
    await drain({ recompute });
    expect(link().state).toBe('suspect');
    // With the rule off (one person testing alone) the same steps re-prove it.
    kv.set('settings', { ...(kv.get('settings') as object), independenceRule: false });
    editTest('measure the time', 'measure time', '2026-12-19T06:08:00Z');
    await drain({ recompute });
    vi.setSystemTime(new Date('2026-12-19T06:10:00Z'));
    await call('simulateBenchRun', { testKey: 'VENT-15', result: 'pass', tested: 'written' });
    await drain({ recompute });
    expect(link().state).toBe('proven');
  });

  it('simulateBenchRun refuses a test outside the demo project, and the link view names a simulated run', async () => {
    await seedVx200();
    const seed = kv.get('seed:status') as { projectId: string };
    kv.set('seed:status', { ...seed, projectId: 'some-other-project' });
    const refused = await call('simulateBenchRun', { testKey: 'VENT-15', result: 'pass' });
    expect(refused).toMatchObject({ ok: false, error: { code: 'VALIDATION', message: expect.stringContaining('demo project') } });
    kv.set('seed:status', seed);
    await call('simulateBenchRun', { testKey: 'VENT-15', result: 'pass' });
    await drain({ recompute });
    const panel = await call('getPanel', { issueKey: 'VENT-15' });
    expect(panel.data.links.filter((l: { provenBy?: { source?: string } }) => l.provenBy?.source === 'simulated').length).toBeGreaterThan(0);
  });

  it('simulateBenchRun of the text the test was written for leaves a changed requirement unproven', async () => {
    await seedVx200();
    await changeR1();
    vi.setSystemTime(new Date('2026-12-19T06:10:00Z'));
    await call('simulateBenchRun', { testKey: 'VENT-15', result: 'pass', tested: 'written' });
    await drain({ recompute });
    const stateOf = async () =>
      (await call('getPanel', { issueKey: 'VENT-8' })).data.links.find((l: { from: { issueKey?: string } }) => l.from.issueKey === 'VENT-15').state;
    expect(await stateOf()).toBe('suspect');
    vi.setSystemTime(new Date('2026-12-19T06:11:00Z'));
    await call('simulateBenchRun', { testKey: 'VENT-15', result: 'pass', tested: 'current' });
    await drain({ recompute });
    expect(await stateOf()).toBe('proven');
    expect(await call('simulateBenchRun', { testKey: 'VENT-15', result: 'pass', tested: 'old' })).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });

  it('getSetup reports the demo complete, at its final readiness, once the seed job alone has run', async () => {
    await requestSeed({ mode: 'new', accountId: 'priya' });
    // Run only the seed job; anything it queued waits.
    const seedEvent = queued.splice(queued.findIndex((q) => q.body.type === 'seed'), 1)[0];
    await recompute({ body: seedEvent.body } as never);
    const setup = (await call('getSetup')).data;
    expect(setup.seedJob.state).toBe('done');
    expect(setup.seed.runsProcessing).toBeUndefined();
    expect(setup.health.lastRecomputeAt).toEqual(expect.any(String));
    const readiness = async () => (await call('getReadiness', { projectKey: 'VENT', fixVersion: '2.4.0' })).data;
    expect(await readiness()).toMatchObject({ percent: 95, gate: 'not-ready' });
    expect((await readiness()).processingRuns).toBeUndefined();

    // A late evidence event for a run the seed already processed is a no-op.
    const snapshot = () => JSON.stringify({ links: [...db.links.values()], evidence: [...db.evidence.values()], audit: db.audit });
    const before = snapshot();
    for (const e of [...db.evidence.values()]) queued.push({ queue: 'tw-recompute', body: { type: 'evidence', evidenceId: e.evidenceId, testIssueId: e.testIssueId } });
    await drain({ recompute });
    expect(snapshot()).toBe(before);
    expect((await readiness()).percent).toBe(95);
  });

  it('getSetup shows the seed, the job and the bench', async () => {
    await seedVx200();
    const res = await call('getSetup');
    expect(res.data).toMatchObject({
      schemaVersion: 6,
      seed: { projectKey: 'VENT', issueCount: 23 },
      seedJob: { state: 'done', done: 23, total: 23 },
      bench: { url: 'https://example.atlassian.net/x1/bench', tokenSet: false },
      graph: { connection: { connected: false } },
    });
  });
});

describe('audit resolvers', () => {
  it('names issues by key in every entry the Audit tab renders (link text, test key, created tasks)', async () => {
    await seedVx200();
    await changeR1();
    await call('createTasks', { projectKey: 'VENT', fixVersion: '2.4.0' });
    vi.setSystemTime(new Date('2026-12-19T06:12:00Z'));
    await call('simulateBenchRun', { testKey: 'VENT-15', result: 'pass', summary: 'Alarm at 29 s' });
    await drain({ recompute });
    const r1c1 = [...db.links.values()].find((l) => l.fromIssueId === issueByKey('VENT-8')!.id && l.linkType === 'implements')!;
    await call('attestLink', { linkId: r1c1.linkId, note: 'Checked' });
    // VENT-23 (T9) loses its kind label: its link is removed.
    issueByKey('VENT-23')!.labels = [];
    queued.push({ queue: 'tw-recompute', body: { type: 'issue', issueId: issueByKey('VENT-23')!.id, eventType: 'avi:jira:updated:issue' } });
    await drain({ recompute });

    const entries: any[] = (await call('listAudit', { projectKey: 'VENT', limit: 500 })).data;
    const key = /^[A-Z][A-Z0-9]*-\d+$/;
    const linkText = /^[A-Z][A-Z0-9]*-\d+ (verifies|implements|mitigates|derives) [A-Z][A-Z0-9]*-\d+$/;
    const actions = new Set(entries.map((e) => e.action));
    for (const a of ['ARTIFACT_REGISTERED', 'LINK_ADDED', 'LINK_REMOVED', 'LINK_STATE_CHANGED', 'LINK_ATTESTED', 'EVIDENCE_RECORDED',
      'CHANGE_SEMANTIC', 'IMPACT_RECORD_POSTED', 'TASKS_CREATED', 'SEED_LOADED']) {
      expect(actions, a).toContain(a);
    }
    for (const e of entries) {
      const where = `${e.action} ${JSON.stringify(e.detail)}`;
      if (e.targetType === 'link') expect(e.detail.link, where).toMatch(linkText);
      if (e.targetType === 'evidence') expect(e.detail.testKey, where).toMatch(key);
      if (e.targetType === 'change') expect(e.detail.issueKey, where).toMatch(key);
      if (e.targetType === 'issue' && e.action !== 'TASKS_CREATED') expect(e.targetId, where).toMatch(key);
      if (e.targetType === 'project') expect(e.targetId, where).toBe('VENT');
    }
    const states = entries.filter((e) => e.action === 'LINK_STATE_CHANGED');
    expect(states.every((e) => ['proven', 'suspect', 'failed', 'unproven'].includes(e.detail.from) && e.detail.to)).toBe(true);
    expect(entries.find((e) => e.action === 'LINK_ADDED' && e.detail.link === 'VENT-9 derives VENT-8')).toBeDefined();
    expect(entries.find((e) => e.action === 'LINK_ATTESTED').detail).toMatchObject({ link: 'VENT-8 implements VENT-4', note: 'Checked' });
    expect(entries.find((e) => e.action === 'LINK_REMOVED').detail.link).toMatch(/^VENT-23 verifies VENT-\d+$/);
    const run = entries.find((e) => e.action === 'EVIDENCE_RECORDED' && e.detail.source === 'simulated');
    expect(run.detail).toMatchObject({ testKey: 'VENT-15', result: 'pass', summary: 'Alarm at 29 s' });
    const tasks = entries.filter((e) => e.action === 'TASKS_CREATED');
    expect(tasks).toHaveLength(1);
    expect(tasks[0].detail).toMatchObject({ created: ['VENT-24', 'VENT-25', 'VENT-26', 'VENT-27', 'VENT-28', 'VENT-29'], count: 6 });
    expect(entries.find((e) => e.action === 'IMPACT_RECORD_POSTED').detail.suspectLinks).toBe(6);
    expect(entries.find((e) => e.action === 'SEED_LOADED')).toMatchObject({ targetType: 'project', targetId: 'VENT', detail: { issues: 23 } });
  });

  it('lists entries with a target type and exports CSV', async () => {
    await seedVx200();
    const list = await call('listAudit', { projectKey: 'VENT', action: 'LINK_ADDED', limit: 5 });
    expect(list.data).toHaveLength(5);
    expect(list.data[0]).toMatchObject({ action: 'LINK_ADDED', targetType: 'link' });
    const csv = await call('exportAudit', { projectKey: 'VENT' });
    expect(csv.data.filename).toBe('tracewright-audit-VENT.csv');
    expect(csv.data.csv.split('\n')[0]).toBe('at,actor,action,target_type,target_id,detail');
  });

  it('listVersions and listProjects read what exists', async () => {
    await seedVx200();
    expect((await call('listVersions', { projectKey: 'VENT' })).data).toEqual([{ id: expect.any(String), name: '2.4.0' }]);
    expect((await call('listProjects')).data).toEqual([{ id: jira.projects.get('VENT')!.id, key: 'VENT', name: 'VX-200 Ventilator Software' }]);
  });
});
