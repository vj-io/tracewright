// Status: run locally
// Mock mode only. Builds realistic resolver results from the VX-200 demo fixture for the
// reference scenario steps 0-5, so screens and tests show the real numbers without Jira.
// Not a second engine: link states per step are written out from the PRD scenario table.
import fixture from '../../../../test/fixtures/vx200.json';
import names from '../../../../names.json';
import type {
  ArtifactRef,
  AuditEntry,
  ChangeSummary,
  Cone,
  ConeEdge,
  ConeNode,
  Kind,
  LinkState,
  LinkType,
  LinkView,
  PanelView,
  PlanItem,
  Readiness,
  Settings,
  Severity,
  SetupView,
  TeamContext,
} from '@shared/types';

export const SITE = 'https://example.atlassian.net';
export const PROJECT = fixture.project.key;
const KEYS = names.seedKeysOnFreshProject as Record<string, string>;

export const PEOPLE = {
  marco: { accountId: 'acc-marco', displayName: 'Marco Bianchi' },
  priya: { accountId: 'acc-priya', displayName: 'Priya Shah' },
  dana: { accountId: 'acc-dana', displayName: 'Dana Kim' },
  lena: { accountId: 'acc-lena', displayName: 'Lena Fischer' },
};
/** Mock mode signs in as the author of the scenario's changes, so the independence rule bites. */
export const CURRENT_USER = PEOPLE.marco;

export type Query = { step: number; flags: Set<string> };

export type MockState = {
  settings: Settings;
  attested: Map<string, { at: string; by: string; note: string }>;
  runs: { test: string; result: 'pass' | 'fail'; at: string; evidenceId: string; summary: string }[];
  escalation: { reason: string; at: string; by: string } | null;
  tasks: Map<string, string>;
  nextTask: number;
  seedJob: { startedAt: number; projectKey: string } | null;
  tokenSet: boolean;
};

export function defaultSettings(): Settings {
  return {
    kindLabels: { ...fixture.kindLabels } as Record<Kind, string>,
    kindIssueTypes: { requirement: [], hazard: [], control: [], test: [] },
    severityLabels: { ...fixture.severityLabels } as Settings['severityLabels'],
    independenceRule: true,
    postImpactRecord: true,
    graphPublishProjects: [],
    protectedTerms: {},
  };
}

export function freshState(): MockState {
  return {
    settings: defaultSettings(),
    attested: new Map(),
    runs: [],
    escalation: null,
    tasks: new Map(),
    nextTask: 24,
    seedJob: null,
    tokenSet: true,
  };
}

// ---- Model -------------------------------------------------------------------------------

type Art = { ref: string; key: string; kind: Kind; title: string; ownSev: number | null; fixVersion: string | null };
const ARTS: Art[] = fixture.artifacts.map((a) => ({
  ref: a.ref,
  key: KEYS[a.ref],
  kind: a.kind as Kind,
  title: a.summary,
  ownSev: a.severity,
  fixVersion: a.fixVersion,
}));
const ART = new Map(ARTS.map((a) => [a.ref, a]));
const BY_KEY = new Map(ARTS.map((a) => [a.key, a]));

type Link = { id: string; from: string; to: string; type: LinkType };
const LINKS: Link[] = fixture.links.map((l, i) => ({
  id: String(20001 + i),
  from: l.dependent,
  to: l.dependedOn,
  type: l.type as LinkType,
}));

const OWNER: Record<Kind, { accountId: string; displayName: string }> = {
  hazard: PEOPLE.priya,
  control: PEOPLE.priya,
  requirement: PEOPLE.marco,
  test: PEOPLE.lena,
};

// Effective severity: the highest hazard severity reachable along dependent -> depended-on.
const EFF = new Map<string, Severity>();
function eff(ref: string): Severity {
  const known = EFF.get(ref);
  if (known) return known;
  const a = ART.get(ref)!;
  const up = LINKS.filter((l) => l.from === ref).map((l) => eff(l.to));
  const v = (a.kind === 'hazard' ? (a.ownSev ?? 1) : Math.max(1, ...up)) as Severity;
  EFF.set(ref, v);
  return v;
}

const NOW = Date.now();
const SEED_AT = new Date(NOW - 2 * 86_400_000).toISOString();
/** The event of the current step happened 2 minutes ago, each earlier step 10 minutes before. */
const at = (q: Query, eventStep: number) => new Date(NOW - ((q.step - eventStep) * 10 + 2) * 60_000).toISOString();
const HIDDEN = new Set(['T2', 'H1']);

export const R1_CHANGE = '01JF3M8Q2T7W9X0Y1Z2A3B4C5D';
export const R6_CHANGE = '01JF3K2B7C9D0E1F2G3H4J5K6M';
/** A low-risk rewording of R7 a minute after the R1 change. R7 has no links, so the scenario's numbers stay. */
export const R7_CHANGE = '01JF3N1A2B3C4D5E6F7G8H9J0K';
const r7At = (q: Query) => new Date(Date.parse(at(q, 2)) + 60_000).toISOString();

function revision(ref: string, q: Query, st: MockState): number {
  if (ref === 'R1' && q.step >= 2) return 2;
  if (ref === 'R7' && q.step >= 2) return 2;
  if (ref === 'R6' && st.escalation) return 2;
  return 1;
}

function refOf(ref: string, q: Query, st: MockState): ArtifactRef {
  if (q.flags.has('redacted') && HIDDEN.has(ref)) return { redacted: true };
  const a = ART.get(ref)!;
  return {
    redacted: false,
    issueKey: a.key,
    kind: a.kind,
    title: a.title,
    revision: revision(ref, q, st),
    effSeverity: eff(ref),
    url: `${SITE}/browse/${a.key}`,
  };
}

const seedRun = (test: string) => {
  const ev = fixture.evidence.find((e) => e.test === test)!;
  return {
    evidenceId: `ev-${ev.externalRunId}`,
    kind: 'run' as const,
    source: 'seed' as const,
    at: ev.runAt,
    summary: `Bench run ${ev.externalRunId}: pass`,
  };
};
const baseline = (l: Link) => ({
  evidenceId: `ev-baseline-${l.id}`,
  kind: 'baseline' as const,
  at: SEED_AT,
  summary: 'Baseline recorded when the link was first seen.',
});

type Proof = Pick<LinkView, 'state' | 'provenBy' | 'suspectSince'>;

/** Link state per scenario step (PRD section 7), then any writes made in this mock session. */
function proof(l: Link, q: Query, st: MockState): Proof {
  const s = q.step;
  const design = l.type !== 'verifies';
  const base: Proof = { state: 'proven', provenBy: design ? baseline(l) : seedRun(l.from) };
  const r1Suspect = { changeId: R1_CHANGE, at: at(q, 2), issueKey: KEYS.R1, revision: 2 };
  const run = (step: number, result: 'pass' | 'fail', summary: string) => ({
    evidenceId: `ev-sim-${l.from}-${step}`,
    kind: 'run' as const,
    source: 'simulated' as const,
    at: at(q, step),
    summary,
  });
  let p = base;
  const touchesR1 = l.from === 'R1' || l.to === 'R1';
  if (s >= 2 && design && touchesR1) {
    p =
      s >= 5
        ? { state: 'proven', provenBy: { evidenceId: `ev-att-${l.id}`, kind: 'attestation', at: at(q, 5), by: PEOPLE.priya.displayName, summary: 'Link still holds after the alarm delay change.' } }
        : { state: 'suspect', suspectSince: r1Suspect };
  } else if (s >= 2 && (l.from === 'T1' || l.from === 'T2') && l.to === 'R1') {
    p = s >= 3 ? { state: 'proven', provenBy: run(3, 'pass', 'Apnoea alarm raised at 8.4 s (limit 10 s)') } : { state: 'suspect', suspectSince: r1Suspect };
  } else if (l.from === 'T8' && s >= 2) {
    if (s === 2) p = l.to === 'R1' ? { state: 'suspect', suspectSince: r1Suspect } : base;
    else if (s === 3) p = { state: 'failed', provenBy: run(3, 'fail', 'Backup ventilation started 7.4 s after the alarm (limit 5 s)') };
    else p = { state: 'proven', provenBy: run(4, 'pass', 'Backup ventilation started 3.1 s after the alarm (limit 5 s)') };
  }
  if (st.escalation && (l.from === 'R6' || l.to === 'R6')) {
    p = { state: 'suspect', suspectSince: { changeId: R6_CHANGE, at: st.escalation.at, issueKey: KEYS.R6, revision: 2 } };
  }
  const posted = st.runs.filter((r) => r.test === l.from && l.type === 'verifies').at(-1);
  if (posted) {
    p = {
      state: posted.result === 'pass' ? 'proven' : 'failed',
      provenBy: { evidenceId: posted.evidenceId, kind: 'run', source: 'simulated', at: posted.at, summary: posted.summary },
    };
  }
  const att = st.attested.get(l.id);
  if (att) p = { state: 'proven', provenBy: { evidenceId: `ev-att-${l.id}-mock`, kind: 'attestation', at: att.at, by: att.by, summary: att.note } };
  return p;
}

/** Plan owner rules: a re-run goes to the test owner; a re-confirm to the teamwork-graph
 *  reviewer, else the depended-on item's owner, else the project lead. */
function ownerOf(l: Link, q: Query) {
  const dependedOnOwner = OWNER[ART.get(l.to)!.kind];
  if (l.type === 'verifies') return { ...OWNER.test, source: 'item-owner' as const };
  if (teamContext(q).status === 'ok') return { ...PEOPLE.priya, source: 'teamwork-graph' as const };
  return dependedOnOwner.accountId !== CURRENT_USER.accountId
    ? { ...dependedOnOwner, source: 'item-owner' as const }
    : { ...PEOPLE.dana, source: 'project-lead' as const };
}

function linkView(l: Link, q: Query, st: MockState): LinkView {
  const p = proof(l, q, st);
  const changeId = p.suspectSince?.changeId ?? R1_CHANGE;
  const { accountId, displayName } = ownerOf(l, q);
  return {
    linkId: l.id,
    type: l.type,
    from: refOf(l.from, q, st),
    to: refOf(l.to, q, st),
    ...p,
    taskKey: st.tasks.get(`${l.id}:${changeId}`),
    ...(p.state === 'proven' ? {} : { owner: { accountId, displayName } }),
  };
}

export const allLinks = (q: Query, st: MockState) => LINKS.map((l) => linkView(l, q, st));
const linkById = (id: string) => LINKS.find((l) => l.id === id);

// ---- Changes and cone --------------------------------------------------------------------

export function changes(q: Query, st: MockState): ChangeSummary[] {
  const list: ChangeSummary[] = [];
  if (q.step >= 2) {
    list.push({
      changeId: R1_CHANGE,
      issueKey: KEYS.R1,
      classification: 'semantic',
      risk: 'high',
      reasons: [{ rule: 'NUMBER', before: '20', after: '10' }],
      fromRevision: 1,
      toRevision: 2,
      actor: PEOPLE.marco.displayName,
      at: at(q, 2),
      impact: { score: 72.9, suspectLinks: 6, coneNodes: 9 },
      text: {
        before: 'REQ: Apnoea alarm delay\nThe ventilator shall raise a high-priority apnoea alarm within 20 s of the last detected breath.',
        after: 'REQ: Apnoea alarm delay\nThe ventilator shall raise a high-priority apnoea alarm within 10 s of the last detected breath.',
      },
    });
    // No impact row here: a cone with no links would add a second "View impact" button to the Changes tab.
    list.push({
      changeId: R7_CHANGE,
      issueKey: KEYS.R7,
      classification: 'semantic',
      risk: 'low',
      reasons: [{ rule: 'WORD_CHANGED', before: 'record', after: 'store' }],
      fromRevision: 1,
      toRevision: 2,
      actor: PEOPLE.marco.displayName,
      at: r7At(q),
      text: {
        before: 'REQ: Alarm event log\nThe event log shall record every alarm with a timestamp.',
        after: 'REQ: Alarm event log\nThe event log shall store every alarm with a timestamp.',
      },
    });
  }
  if (q.step >= 1) {
    list.push({
      changeId: R6_CHANGE,
      issueKey: KEYS.R6,
      classification: st.escalation ? 'semantic' : 'editorial',
      ...(st.escalation ? { risk: 'high' as const } : {}),
      reasons: [{ rule: 'SPELLING', before: 'adjustible', after: 'adjustable' }],
      fromRevision: 1,
      toRevision: st.escalation ? 2 : 1,
      actor: PEOPLE.marco.displayName,
      at: at(q, 1),
      ...(st.escalation ? { escalated: st.escalation } : {}),
    });
  }
  return list.sort((a, b) => b.at.localeCompare(a.at));
}

const CONE_RING1 = ['C1', 'R2', 'R3', 'T1', 'T2', 'T8'];
const CONE_RING2 = ['H1', 'T3', 'T4'];

export function cone(q: Query, st: MockState): Cone {
  // The origin is nodes[0] (ring 0), as the backend sends it.
  const refs = ['R1', ...CONE_RING1, ...CONE_RING2];
  const nodes: ConeNode[] = refs.map((ref) => ({
    ref: refOf(ref, q, st),
    ring: ref === 'R1' ? 0 : CONE_RING1.includes(ref) ? 1 : 2,
    direction: ART.get(ref)!.kind === 'hazard' || ref === 'C1' ? 'up' : 'down',
  }));
  const indexOf = (ref: string) => refs.indexOf(ref);
  const inCone = (ref: string) => refs.includes(ref);
  const edges: ConeEdge[] = LINKS.filter((l) => inCone(l.from) && inCone(l.to)).map((l) => ({
    linkId: l.id,
    fromIndex: indexOf(l.from),
    toIndex: indexOf(l.to),
    type: l.type,
    state: proof(l, q, st).state,
  }));
  const result: Cone = {
    changeId: R1_CHANGE,
    origin: refOf('R1', q, st),
    nodes,
    edges,
    score: 72.9,
    truncated: false,
    hiddenCount: q.flags.has('redacted') ? 2 : 0,
    computedAt: at(q, 2),
  };
  if (q.flags.has('truncated')) addOverflow(result);
  return result;
}

/** Forced state "truncated": 300 items (origin not counted) cut down from 412, as the engine caps it.
 *  totalNodes counts like nodes.length, so it includes the origin. */
function addOverflow(c: Cone) {
  const r2 = c.nodes.findIndex((n) => !n.ref.redacted && n.ref.issueKey === KEYS.R2);
  const extra = 301 - c.nodes.length;
  for (let i = 0; i < extra; i++) {
    const key = `${PROJECT}-${1001 + i}`;
    c.nodes.push({
      ref: { redacted: false, issueKey: key, kind: 'test', title: `TEST: Alarm regression case ${i + 1}`, revision: 1, effSeverity: 3, url: `${SITE}/browse/${key}` },
      ring: 2,
      direction: 'down',
    });
    c.edges.push({ linkId: `syn-${i}`, fromIndex: c.nodes.length - 1, toIndex: r2, type: 'verifies', state: 'proven' });
  }
  c.truncated = true;
  c.totalNodes = 413;
  c.score = Math.round((72.9 + extra * 9 * 0.7) * 10) / 10;
}

// ---- Resolver results ---------------------------------------------------------------------

export function panel(issueKey: string, q: Query, st: MockState): PanelView | null {
  const a = BY_KEY.get(q.flags.has('no-links') ? KEYS.R7 : issueKey);
  if (!a) return null;
  const links = allLinks(q, st).filter((l, i) => LINKS[i].from === a.ref || LINKS[i].to === a.ref);
  const latest = changes(q, st).find((c) => c.issueKey === a.key);
  return {
    item: refOf(a.ref, q, st),
    links,
    proven: links.filter((l) => l.state === 'proven').length,
    total: links.length,
    latestChange: latest,
    cone: a.ref === 'R1' && q.step >= 2 ? cone(q, st) : undefined,
    pending: q.flags.has('recomputing'),
    computedAt: new Date(Date.now() - 12_000).toISOString(),
  };
}

const sevThenKey = (x: { sev: number; key: string }, y: { sev: number; key: string }) =>
  y.sev - x.sev || x.key.localeCompare(y.key, 'en', { numeric: true });

export function readiness(q: Query, st: MockState, fixVersion?: string): Readiness {
  const empty = q.flags.has('empty');
  const links = empty ? [] : allLinks(q, st);
  const gaps = empty ? [] : [{ rule: 'NO_TEST' as const, item: refOf('R7', q, st) }];
  const count = (s: LinkState) => links.filter((l) => l.state === s).length;
  const units = links.length + gaps.length;
  const counts = {
    units,
    proven: count('proven'),
    suspect: count('suspect'),
    failed: count('failed'),
    unproven: count('unproven') + gaps.length,
  };
  const blockers = links
    .filter((l) => l.state !== 'proven')
    .sort((a, b) => sevThenKey({ sev: linkSev(a), key: keyOf(a) }, { sev: linkSev(b), key: keyOf(b) }));
  return {
    projectKey: PROJECT,
    fixVersion,
    percent: units ? Math.floor((100 * counts.proven) / units) : null,
    gate: counts.suspect + counts.failed + counts.unproven === 0 ? 'ready' : 'not-ready',
    counts,
    // Every suspect link in the scenario comes from the R1 number change or an escalation: high risk.
    suspectRisk: { high: counts.suspect, low: 0 },
    blockers,
    gaps,
    hiddenCount: q.flags.has('redacted') ? 2 : 0,
    computedAt: new Date(Date.now() - 8_000).toISOString(),
  };
}
const sevOf = (r: ArtifactRef) => (r.redacted ? 1 : r.effSeverity);
const linkSev = (l: LinkView) => Math.max(sevOf(l.from), sevOf(l.to));
const keyOf = (l: LinkView) => (l.from.redacted ? '￿' : l.from.issueKey);

export function teamContext(q: Query): TeamContext {
  const fetchedAt = new Date(NOW - 3 * 60_000).toISOString();
  if (q.flags.has('graph-unavailable'))
    return { status: 'unavailable', teams: [], members: [], fetchedAt, reason: 'Teamwork Graph answered with HTTP 503.' };
  if (q.flags.has('graph-empty'))
    return { status: 'empty', teams: [], members: [], fetchedAt, reason: `No team is linked to the ${PROJECT} space.` };
  if (q.flags.has('graph-skipped')) return { status: 'skipped', teams: [], members: [], fetchedAt };
  return {
    status: 'ok',
    teams: [{ id: 'ari:cloud:identity::team/device-safety', name: 'Device Safety' }],
    members: Object.values(PEOPLE),
    fetchedAt,
  };
}

export function plan(q: Query, st: MockState): PlanItem[] {
  if (q.flags.has('empty')) return [];
  const items = allLinks(q, st)
    .map((link, i) => ({ link, l: LINKS[i] }))
    .filter(({ link }) => (link.type === 'verifies' ? link.state !== 'proven' : link.state === 'suspect'))
    .map(({ link, l }): PlanItem => {
      const changeId = link.suspectSince?.changeId ?? R1_CHANGE;
      const key = `${l.id}:${changeId}`;
      const target = ART.get(l.to)!;
      const rerun = link.type === 'verifies';
      const reason = rerun
        ? link.state === 'failed'
          ? `The latest run of ${KEYS[l.from]} failed.`
          : `${target.key} is now at revision ${revision(l.to, q, st)}; the last passing run was against revision 1.`
        : changeId === R6_CHANGE
          ? `${KEYS.R6} was escalated to a semantic change. Confirm the link still holds.`
          : `${KEYS.R1} changed (number 20 → 10). Confirm the link still holds.`;
      const owner = ownerOf(l, q);
      return {
        key,
        type: rerun ? 'rerun' : 'reconfirm',
        link,
        reason,
        effSeverity: Math.max(eff(l.from), eff(l.to)) as Severity,
        ...(link.state === 'suspect' ? { risk: 'high' as const } : {}),
        suggestedOwner: owner,
        taskKey: st.tasks.get(key),
      };
    });
  return items.sort(
    (a, b) =>
      b.effSeverity - a.effSeverity ||
      Number(a.type === 'reconfirm') - Number(b.type === 'reconfirm') ||
      a.key.localeCompare(b.key, 'en', { numeric: true }),
  );
}

const linkText = (l: Link) => `${KEYS[l.from]} ${l.type} ${KEYS[l.to]}`;

export function audit(q: Query, st: MockState): AuditEntry[] {
  if (q.flags.has('empty')) return [];
  const rows: AuditEntry[] = [];
  let n = 0;
  const add = (when: string, actor: string | undefined, action: string, targetType: string, targetId: string, detail: Record<string, unknown>) =>
    rows.push({ auditId: `aud-${String(++n).padStart(4, '0')}`, at: when, actor, action, targetType, targetId, detail });
  add(SEED_AT, PEOPLE.marco.displayName, 'SEED_LOADED', 'project', PROJECT, { issues: 23, links: 23, runs: 9 });
  ARTS.forEach((a) => add(SEED_AT, undefined, 'ARTIFACT_REGISTERED', 'issue', a.key, { kind: a.kind, revision: 1 }));
  LINKS.forEach((l) => add(SEED_AT, undefined, 'LINK_ADDED', 'link', l.id, { link: linkText(l) }));
  fixture.evidence.forEach((e) => add(e.runAt, undefined, 'EVIDENCE_RECORDED', 'issue', KEYS[e.test], { result: e.result, source: 'seed', run: e.externalRunId }));
  if (q.step >= 1) add(at(q, 1), PEOPLE.marco.displayName, 'CHANGE_EDITORIAL', 'issue', KEYS.R6, { rule: 'SPELLING', before: 'adjustible', after: 'adjustable' });
  const stateRow = (step: number, l: Link, from: LinkState, to: LinkState) =>
    add(at(q, step), undefined, 'LINK_STATE_CHANGED', 'link', l.id, { link: linkText(l), from, to });
  const r1Links = LINKS.filter((l) => l.from === 'R1' || l.to === 'R1');
  if (q.step >= 2) {
    add(at(q, 2), PEOPLE.marco.displayName, 'CHANGE_SEMANTIC', 'issue', KEYS.R1, { rule: 'NUMBER', before: '20', after: '10', revision: 2 });
    r1Links.forEach((l) => stateRow(2, l, 'proven', 'suspect'));
    add(at(q, 2), undefined, 'IMPACT_RECORD_POSTED', 'issue', KEYS.R1, { score: 72.9, suspectLinks: 6 });
    add(r7At(q), PEOPLE.marco.displayName, 'CHANGE_SEMANTIC', 'issue', KEYS.R7, { rule: 'WORD_CHANGED', before: 'record', after: 'store', revision: 2 });
  }
  if (q.step >= 3) {
    (['T1', 'T2', 'T8'] as const).forEach((t) =>
      add(at(q, 3), PEOPLE.marco.displayName, 'EVIDENCE_RECORDED', 'issue', KEYS[t], { result: t === 'T8' ? 'fail' : 'pass', source: 'simulated' }),
    );
    LINKS.filter((l) => ['T1', 'T2'].includes(l.from) && l.to === 'R1').forEach((l) => stateRow(3, l, 'suspect', 'proven'));
    LINKS.filter((l) => l.from === 'T8').forEach((l) => stateRow(3, l, l.to === 'R1' ? 'suspect' : 'proven', 'failed'));
  }
  if (q.step >= 4) {
    add(at(q, 4), PEOPLE.marco.displayName, 'EVIDENCE_RECORDED', 'issue', KEYS.T8, { result: 'pass', source: 'simulated' });
    LINKS.filter((l) => l.from === 'T8').forEach((l) => stateRow(4, l, 'failed', 'proven'));
  }
  if (q.step >= 5) {
    r1Links
      .filter((l) => l.type !== 'verifies')
      .forEach((l) => {
        add(at(q, 5), PEOPLE.priya.displayName, 'LINK_ATTESTED', 'link', l.id, { link: linkText(l), note: 'Link still holds after the alarm delay change.' });
        stateRow(5, l, 'suspect', 'proven');
      });
  }
  for (const [id, a] of st.attested) add(a.at, a.by, 'LINK_ATTESTED', 'link', id, { link: linkText(linkById(id)!), note: a.note });
  for (const r of st.runs) add(r.at, CURRENT_USER.displayName, 'EVIDENCE_RECORDED', 'issue', KEYS[r.test], { result: r.result, source: 'simulated' });
  if (st.escalation) add(st.escalation.at, st.escalation.by, 'CHANGE_ESCALATED', 'issue', KEYS.R6, { reason: st.escalation.reason });
  return rows.sort((a, b) => b.at.localeCompare(a.at) || b.auditId.localeCompare(a.auditId));
}

export function setup(q: Query, st: MockState): SetupView {
  const keyMap = Object.fromEntries(ARTS.map((a) => [a.ref, a.key]));
  const total = ARTS.length;
  let seedJob: SetupView['seedJob'];
  let seeded = !q.flags.has('fresh') && !q.flags.has('seeding') && !q.flags.has('seed-failed');
  if (q.flags.has('seeding')) seedJob = { state: 'running', done: 14, total };
  if (q.flags.has('seed-failed'))
    seedJob = { state: 'failed', done: 0, total, error: 'Jira refused to create the project: you need the Administer Jira permission to create projects.' };
  if (st.seedJob) {
    const done = Math.min(total, Math.floor((Date.now() - st.seedJob.startedAt) / 200));
    seedJob = { state: done >= total ? 'done' : 'running', done, total };
    seeded = done >= total;
  }
  const connected = q.flags.has('graph-connected');
  return {
    schemaVersion: q.flags.has('fresh') ? null : 6,
    seed: seeded ? { projectKey: st.seedJob?.projectKey ?? PROJECT, issueCount: total, keyMap, createdAt: SEED_AT } : undefined,
    seedJob,
    settings: st.settings,
    bench: { url: 'https://7d3c1b2a-5e4f.hello.atlassian-dev.net/x1/Rk2xYw9TqLm', tokenSet: st.tokenSet },
    graph: {
      read: q.flags.has('fresh') ? null : teamContext(q),
      connection: connected ? { connected: true, connectedAt: SEED_AT } : { connected: false },
      published: connected
        ? { accepted: 12, rejected: 0, pending: 0, skipped: 0, lastSyncAt: new Date(NOW - 5 * 60_000).toISOString() }
        : { accepted: 0, rejected: 0, pending: 0, skipped: 12 },
    },
    health: { lastRecomputeAt: q.flags.has('fresh') ? undefined : new Date(NOW - 60_000).toISOString(), appVersion: '1.0.0' },
  };
}

// ---- Writes -------------------------------------------------------------------------------

export function attest(linkId: string, note: string, q: Query, st: MockState): LinkView | 'INDEPENDENCE' | 'TEST_LINK' | null {
  const l = linkById(linkId);
  if (!l) return null;
  if (l.type === 'verifies') return 'TEST_LINK';
  const view = linkView(l, q, st);
  const authorIsMe = view.suspectSince !== undefined; // every scenario change was made by Marco
  if (st.settings.independenceRule && authorIsMe) return 'INDEPENDENCE';
  st.attested.set(linkId, { at: new Date().toISOString(), by: CURRENT_USER.displayName, note });
  return linkView(l, q, st);
}

export function testRefFor(testKey: string): string | null {
  const a = BY_KEY.get(testKey);
  return a && a.kind === 'test' ? a.ref : null;
}

export function testOptions(): { ref: string; key: string; title: string }[] {
  return ARTS.filter((a) => a.kind === 'test').map((a) => ({ ref: a.ref, key: a.key, title: a.title }));
}
