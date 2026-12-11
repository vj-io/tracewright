// Status: run locally
// Mock mode and tests only: stands in for @forge/bridge (aliased in vite.config.mts).
// URL query: ?module=tw-proof-panel|tw-release-page|tw-setup-page &issue=VENT-8 &step=0..5
//   &state=<flag>[,<flag>] &tab=plan &theme=dark   (flags are listed in readQuery below)
import type { Envelope, ErrorCode, ResolverMap, ResolverName } from '@shared/types';
import * as S from './scenario';


/** Forced states: setup-pending, not-trace, no-links, redacted, truncated, error, rate-limited,
 *  graph-unavailable, graph-empty, graph-skipped, graph-connected, loading, recomputing, empty,
 *  fresh, seeding, seed-failed. */
export function readQuery(search = typeof window === 'undefined' ? '' : window.location.search) {
  const p = new URLSearchParams(search);
  return {
    module: p.get('module') ?? 'tw-proof-panel',
    issue: p.get('issue') ?? 'VENT-8',
    tab: p.get('tab') ?? '',
    theme: p.get('theme') ?? 'light',
    step: Math.min(5, Math.max(0, Number(p.get('step') ?? 5) || 0)),
    flags: new Set((p.get('state') ?? '').split(',').filter(Boolean)),
  };
}

let state = S.freshState();
/** Tests reset the in-memory backend between cases. */
export function resetMock() {
  state = S.freshState();
  navigations.length = 0;
}
export const navigations: unknown[] = [];

const LATENCY_MS = 200;
const fail = (code: ErrorCode, message: string) => ({ ok: false as const, error: { code, message } });
const ok = <T>(data: T) => ({ ok: true as const, data });

type Handler<K extends ResolverName> = (p: ResolverMap[K][0], q: S.Query) => Envelope<ResolverMap[K][1]>;
type Handlers = { [K in ResolverName]: Handler<K> };

const handlers: Handlers = {
  getPanel: (p, q) => {
    if (q.flags.has('not-trace')) return fail('NOT_TRACE_ITEM', `${p.issueKey} has no Tracewright kind.`);
    const view = S.panel(p.issueKey, q, state);
    return view ? ok(view) : fail('NOT_TRACE_ITEM', `${p.issueKey} has no Tracewright kind.`);
  },
  getCone: (p, q) => (p.changeId === S.R1_CHANGE && q.step >= 2 ? ok(S.cone(q, state)) : fail('NOT_FOUND', 'No cone is stored for this change.')),
  listChanges: (_p, q) => ok(q.flags.has('empty') ? [] : S.changes(q, state)),
  escalateChange: (p, q) => {
    const reason = p.reason.trim();
    if (reason.length < 10 || reason.length > 500) return fail('VALIDATION', 'The reason must be 10 to 500 characters.');
    const c = S.changes(q, state).find((x) => x.changeId === p.changeId);
    if (!c) return fail('NOT_FOUND', 'This change no longer exists.');
    if (c.classification === 'semantic') return fail('VALIDATION', 'This change is already semantic.');
    state.escalation = { reason, at: new Date().toISOString(), by: S.CURRENT_USER.displayName };
    return ok(S.changes(q, state).find((x) => x.changeId === p.changeId)!);
  },
  attestLink: (p, q) => {
    if (!p.note.trim()) return fail('VALIDATION', 'A note is required.');
    const r = S.attest(p.linkId, p.note.trim(), q, state);
    if (r === 'TEST_LINK') return fail('VALIDATION', 'This is a test link. Only a passing run proves it.');
    if (r === 'INDEPENDENCE')
      return fail('INDEPENDENCE_VIOLATION', 'The person confirming made the change that put this link in question.');
    return r ? ok(r) : fail('NOT_FOUND', 'This link no longer exists.');
  },
  getReadiness: (p, q) => ok(S.readiness(q, state, p.fixVersion)),
  listTraceLinks: (_p, q) => ok(q.flags.has('empty') ? [] : S.allLinks(q, state)),
  getPlan: (_p, q) => ok(S.plan(q, state)),
  createTasks: (_p, q) => {
    const items = S.plan(q, state);
    const created = items
      .filter((i) => !i.taskKey)
      .slice(0, 25)
      .map((i) => {
        const taskKey = `${S.PROJECT}-${state.nextTask++}`;
        state.tasks.set(i.key, taskKey);
        return { key: i.key, taskKey };
      });
    return ok({ created, skipped: items.length - created.length });
  },
  getTeamContext: (_p, q) => ok(S.teamContext(q)),
  getSetup: (_p, q) => ok(S.setup(q, state)),
  seedDemo: (p) => {
    if (p.mode === 'existing' && !p.projectKey) return fail('VALIDATION', 'Choose a project.');
    state.seedJob = { startedAt: Date.now(), projectKey: p.mode === 'new' ? S.PROJECT : p.projectKey! };
    return ok({ jobId: 'job-seed-1' });
  },
  reindexProject: () => ok({ jobId: 'job-reindex-1' }),
  simulateBenchRun: (p) => {
    const test = S.testRefFor(p.testKey);
    if (!test) return fail('VALIDATION', `${p.testKey} is not a test in the trace model.`);
    const evidenceId = `ev-sim-${Date.now().toString(36)}`;
    const summary = p.summary?.trim() || `Simulated run: ${p.result}`;
    state.runs.push({ test, result: p.result, at: new Date().toISOString(), evidenceId, summary });
    return ok({ evidenceId });
  },
  rotateBenchToken: (_p, q) => {
    state.tokenSet = true;
    return ok({ token: 'twb_4pQ7xK2mV9sL0dR8nZ3cY6hT1wF5gJ', url: S.setup(q, state).bench.url });
  },
  saveSettings: (p) => {
    state.settings = p.settings;
    return ok(state.settings);
  },
  exportAudit: (p, q) => {
    const rows = S.audit(q, state);
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = ['at,actor,action,target_type,target_id,detail']
      .concat(rows.map((r) => [r.at, r.actor, r.action, r.targetType, r.targetId, JSON.stringify(r.detail)].map(esc).join(',')))
      .join('\n');
    return ok({ filename: `tracewright-audit-${p.projectKey}.csv`, csv });
  },
  listAudit: (p, q) => ok(S.audit(q, state).filter((r) => !p.action || r.action === p.action).slice(0, p.limit ?? 200)),
  listVersions: () => ok([{ id: '10000', name: '2.4.0' }]),
  listProjects: () =>
    ok([
      { id: '10000', key: S.PROJECT, name: 'VX-200 Ventilator' },
      { id: '10001', key: 'INF', name: 'Infusion Pump IP-7' },
    ]),
};

export async function invoke(name: string, payload?: Record<string, unknown>): Promise<unknown> {
  const q = readQuery();
  if (q.flags.has('loading')) return new Promise(() => {}); // never settles: the loading state
  await new Promise((r) => setTimeout(r, LATENCY_MS));
  if (q.flags.has('setup-pending')) return fail('SETUP_PENDING', 'The database is still being created.');
  if (q.flags.has('rate-limited')) return fail('RATE_LIMITED', 'Jira answered 429 Too Many Requests.');
  if (q.flags.has('error')) return fail('INTERNAL', 'Forge SQL did not answer within 5 seconds.');
  const h = handlers[name as ResolverName] as Handler<ResolverName> | undefined;
  if (!h) return fail('NOT_FOUND', `No resolver named ${name}.`);
  return h((payload ?? {}) as never, { step: q.step, flags: q.flags });
}

export const view = {
  getContext: async () => {
    const q = readQuery();
    return {
      moduleKey: q.module,
      accountId: S.CURRENT_USER.accountId,
      siteUrl: S.SITE,
      localId: `ari:cloud:ecosystem::extension/mock-app/mock-env/static/${q.module}`,
      environmentId: 'mock-env',
      environmentType: 'DEVELOPMENT',
      locale: 'en-US',
      timezone: 'UTC',
      extension:
        q.module === 'tw-setup-page'
          ? { type: 'jira:adminPage' }
          : { type: q.module, issue: { key: q.issue, id: '10008' }, project: { key: S.PROJECT, id: '10000' } },
    };
  },
  theme: {
    enable: async () => {
      const { setGlobalTheme } = await import('@atlaskit/tokens/set-global-theme');
      await setGlobalTheme({ colorMode: readQuery().theme === 'dark' ? 'dark' : 'light' });
    },
  },
  createHistory: async () => ({
    location: { pathname: `/${readQuery().tab}` },
    listen: () => () => {},
    push: () => {},
  }),
};

export const router = {
  navigate: async (location: unknown) => {
    navigations.push(location);
    console.info('[mock router] navigate', location);
  },
  open: async (location: unknown) => {
    navigations.push(location);
    console.info('[mock router] open', location);
  },
};

export const events = {
  on: async (_event: string, _cb: (payload?: unknown) => void) => ({ unsubscribe: () => {} }),
};
