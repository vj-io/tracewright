// Status: run locally
// In-memory stand-ins at the adapter boundary, shared by the backend tests:
// - fakeSql implements every function of src/adapters/sql.ts over Maps (not SQL text);
// - fakeJiraModule replaces src/adapters/jira.ts with a small Jira site (issues, links, users, permissions);
// - fakeKvsModule and FakeQueue replace @forge/kvs and the Queue of @forge/events underneath the real adapters.
// Each test file wires them in with vi.mock and calls resetFakes() before each test.
import { vi } from 'vitest';
import type * as Sql from '../../src/adapters/sql';
import type {
  ArtifactRecord,
  AuditRecord,
  ChangeRecord,
  EvidenceRecord,
  GraphStatus,
  ImpactRecord,
  LinkRecord,
} from '../../src/adapters/sql';
import type { JiraIssue, JiraProject } from '../../src/adapters/jira';
import type { ArtifactRef } from '../../src/shared/types';

const actualJira = await vi.importActual<typeof import('../../src/adapters/jira')>('../../src/adapters/jira');

const clone = <T>(value: T): T => structuredClone(value);
const byTime = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// ---------- SQL ----------

export const db = {
  artifacts: new Map<string, ArtifactRecord>(),
  links: new Map<string, LinkRecord>(),
  changes: new Map<string, ChangeRecord>(),
  evidence: new Map<string, EvidenceRecord>(),
  impacts: new Map<string, ImpactRecord>(),
  audit: [] as AuditRecord[],
  /** When set, every SQL call throws it (resolver envelope tests). */
  failWith: undefined as Error | undefined,
};

function guarded<F extends (...args: any[]) => any>(fn: F): (...args: Parameters<F>) => Promise<Awaited<ReturnType<F>>> {
  const wrapped = async (...args: Parameters<F>) => {
    if (db.failWith) throw db.failWith;
    return clone(await fn(...args));
  };
  return wrapped as (...args: Parameters<F>) => Promise<Awaited<ReturnType<F>>>;
}

const live = (a: ArtifactRecord) => !a.deleted;

export const fakeSql: typeof Sql = {
  getArtifact: guarded((id: string) => db.artifacts.get(id)),
  getArtifactByKey: guarded((key: string) => [...db.artifacts.values()].find((a) => a.issueKey === key && live(a))),
  listArtifacts: guarded((projectId: string) => [...db.artifacts.values()].filter((a) => a.projectId === projectId && live(a))),
  upsertArtifact: guarded((a: ArtifactRecord) => {
    const old = db.artifacts.get(a.issueId);
    db.artifacts.set(a.issueId, clone({ ...a, createdAt: old?.createdAt ?? a.createdAt }));
  }),
  markArtifactDeleted: guarded((id: string, at: string) => {
    const a = db.artifacts.get(id);
    if (a) db.artifacts.set(id, { ...a, deleted: true, updatedAt: at });
  }),
  getArtifacts: guarded((ids: string[]) => ids.flatMap((id) => (db.artifacts.has(id) ? [db.artifacts.get(id)!] : []))),
  getArtifactsByKeys: guarded((keys: string[]) => [...db.artifacts.values()].filter((a) => keys.includes(a.issueKey) && live(a))),
  listProjects: guarded(() => {
    const seen = new Map<string, string>();
    for (const a of db.artifacts.values()) if (live(a)) seen.set(a.projectId, a.projectKey);
    return [...seen].map(([projectId, projectKey]) => ({ projectId, projectKey }));
  }),
  getProjectByKey: guarded((key: string) => {
    const a = [...db.artifacts.values()].find((x) => x.projectKey === key);
    return a ? { projectId: a.projectId, projectKey: a.projectKey } : undefined;
  }),
  getLink: guarded((id: string) => db.links.get(id)),
  listLinksByProject: guarded((projectId: string) => [...db.links.values()].filter((l) => l.projectId === projectId)),
  listLinksForIssue: guarded((id: string) => [...db.links.values()].filter((l) => l.fromIssueId === id || l.toIssueId === id)),
  upsertLink: guarded((l: LinkRecord) => {
    const old = db.links.get(l.linkId);
    db.links.set(l.linkId, clone({ ...l, createdAt: old?.createdAt ?? l.createdAt }));
  }),
  listLinksTouchingProject: guarded((projectId: string) =>
    [...db.links.values()].filter((l) => l.projectId === projectId || db.artifacts.get(l.toIssueId)?.projectId === projectId),
  ),
  setLinkTask: guarded((id: string, taskIssueKey: string, changeId: string | null, at: string) => {
    const l = db.links.get(id);
    if (l) db.links.set(id, { ...l, taskIssueKey, taskForChangeId: changeId, updatedAt: at });
  }),
  setLinkState: guarded((id: string, c: Sql.LinkStateColumns, at: string) => {
    const l = db.links.get(id);
    if (l) db.links.set(id, { ...l, ...clone(c), updatedAt: at });
  }),
  deleteLink: guarded((id: string) => void db.links.delete(id)),
  insertChange: guarded((c: ChangeRecord) => {
    if (db.changes.has(c.changeId)) throw new Error(`duplicate change ${c.changeId}`);
    db.changes.set(c.changeId, clone(c));
  }),
  getChange: guarded((id: string) => db.changes.get(id)),
  listChangesByIssue: guarded((id: string) =>
    [...db.changes.values()]
      .filter((c) => c.issueId === id)
      .sort((a, b) => byTime(b.createdAt, a.createdAt) || byTime(b.changeId, a.changeId)),
  ),
  listChangesByProject: guarded((projectId: string, limit = 50) =>
    [...db.changes.values()]
      .filter((c) => c.projectId === projectId)
      .sort((a, b) => byTime(b.createdAt, a.createdAt) || byTime(b.changeId, a.changeId))
      .slice(0, Math.min(limit, 200)),
  ),
  markChangeEscalated: guarded((id: string, toRevision: number, by: string, reason: string, at: string) => {
    const c = db.changes.get(id);
    if (c) db.changes.set(id, { ...c, classification: 'semantic', toRevision, escalatedBy: by, escalationReason: reason, escalatedAt: at });
  }),
  listChangesForIssues: guarded((ids: string[]) =>
    [...db.changes.values()]
      .filter((c) => ids.includes(c.issueId))
      .sort((a, b) => byTime(a.createdAt, b.createdAt) || byTime(a.changeId, b.changeId)),
  ),
  insertEvidence: guarded((e: EvidenceRecord) => {
    const duplicate =
      e.testIssueId !== null &&
      e.externalRunId !== null &&
      [...db.evidence.values()].some((x) => x.testIssueId === e.testIssueId && x.externalRunId === e.externalRunId);
    if (duplicate || db.evidence.has(e.evidenceId)) return false;
    db.evidence.set(e.evidenceId, clone(e));
    return true;
  }),
  getEvidence: guarded((id: string) => db.evidence.get(id)),
  listEvidenceByIds: guarded((ids: string[]) => ids.flatMap((id) => (db.evidence.has(id) ? [db.evidence.get(id)!] : []))),
  findRunByExternalId: guarded((testIssueId: string, externalRunId: string) =>
    [...db.evidence.values()].find((e) => e.testIssueId === testIssueId && e.externalRunId === externalRunId),
  ),
  listEvidenceForTests: guarded((ids: string[]) =>
    [...db.evidence.values()].filter((e) => e.testIssueId !== null && ids.includes(e.testIssueId)).sort((a, b) => byTime(a.runAt, b.runAt)),
  ),
  listEvidenceForLinks: guarded((ids: string[]) =>
    [...db.evidence.values()].filter((e) => e.linkId !== null && ids.includes(e.linkId)).sort((a, b) => byTime(a.runAt, b.runAt)),
  ),
  setEvidenceCovers: guarded((id: string, covers: Record<string, number>) => {
    const e = db.evidence.get(id);
    if (e) db.evidence.set(id, { ...e, covers: clone(covers) });
  }),
  setEvidenceGraphStatus: guarded((id: string, status: GraphStatus, externalId: string | null) => {
    const e = db.evidence.get(id);
    if (e) db.evidence.set(id, { ...e, graphStatus: status, graphExternalId: externalId });
  }),
  listEvidenceForGraph: guarded((statuses: GraphStatus[], limit = 500) =>
    [...db.evidence.values()].filter((e) => e.kind === 'run' && statuses.includes(e.graphStatus)).slice(0, limit),
  ),
  countEvidenceByGraphStatus: guarded(() => {
    const counts: Record<GraphStatus, number> = { pending: 0, accepted: 0, rejected: 0, skipped: 0 };
    for (const e of db.evidence.values()) if (e.kind === 'run') counts[e.graphStatus] += 1;
    return counts;
  }),
  upsertImpact: guarded((i: ImpactRecord) => {
    const old = db.impacts.get(i.changeId);
    db.impacts.set(i.changeId, clone({ ...i, recordCommentId: old?.recordCommentId ?? i.recordCommentId, createdAt: old?.createdAt ?? i.createdAt }));
  }),
  getImpact: guarded((id: string) => db.impacts.get(id)),
  listImpacts: guarded((ids: string[]) => ids.flatMap((id) => (db.impacts.has(id) ? [db.impacts.get(id)!] : []))),
  setImpactComment: guarded((id: string, commentId: string) => {
    const i = db.impacts.get(id);
    if (i) db.impacts.set(id, { ...i, recordCommentId: commentId });
  }),
  appendAudit: guarded((entry: AuditRecord) => void db.audit.push(clone(entry))),
  listAudit: guarded((projectId: string, q: Sql.AuditQuery = {}) =>
    db.audit
      .filter((a) => a.projectId === projectId && (!q.action || a.action === q.action))
      .filter((a) => (!q.from || a.at >= q.from) && (!q.to || a.at <= q.to))
      .sort((a, b) => byTime(b.at, a.at) || byTime(b.auditId, a.auditId))
      .slice(0, Math.min(q.limit ?? 100, 5000)),
  ),
};

// ---------- KVS (under the real adapters/kvs.ts) ----------

export const kv = new Map<string, unknown>();
export const fakeKvsModule = {
  kvs: {
    get: async (key: string) => clone(kv.get(key)),
    set: async (key: string, value: unknown) => void kv.set(key, clone(value)),
    delete: async (key: string) => void kv.delete(key),
  },
};

// ---------- Queue (under the real adapters/queue.ts) ----------

export type Queued = { queue: string; body: any; delayInSeconds?: number };
export const queued: Queued[] = [];
export class FakeQueue {
  constructor(private readonly opts: { key: string }) {}
  async push(events: { body: unknown; delayInSeconds?: number } | { body: unknown; delayInSeconds?: number }[]) {
    for (const e of Array.isArray(events) ? events : [events]) {
      queued.push({ queue: this.opts.key, body: clone(e.body), delayInSeconds: e.delayInSeconds });
    }
  }
}

// ---------- Jira ----------

/** sourceId is the issue the link type's outward phrase belongs to ("source blocks destination"). */
type FakeLink = { id: string; type: { id: string; name: string; inward: string; outward: string }; sourceId: string; destinationId: string };
type FakeIssue = {
  id: string;
  key: string;
  projectId: string;
  summary: string;
  description: unknown;
  labels: string[];
  issuetype: { id: string; name: string };
  fixVersions: { name: string }[];
  assignee: string | null;
  reporter: string;
  updated: string;
  lastEditor?: string;
};
type FakeProject = JiraProject & { versions: { id: string; name: string }[]; next: number };

export const APP_USER = 'app-user';

export const jira = {
  site: 'https://example.atlassian.net',
  /** The person behind asUser calls. */
  currentUser: 'priya',
  issues: new Map<string, FakeIssue>(),
  links: new Map<string, FakeLink>(),
  projects: new Map<string, FakeProject>(),
  comments: [] as { id: string; issueId: string; body: any }[],
  users: new Map<string, string>(),
  /** accountId → issue keys that person cannot see. */
  hidden: new Map<string, Set<string>>(),
  /** accountId → permissions held (EDIT_ISSUES, CREATE_ISSUES, ADMINISTER). */
  permissions: new Map<string, Set<string>>(),
  linkTypes: [] as FakeLink['type'][],
  /** A site that stores POST /issueLink ends the other way round, to test the seeder's direction check. */
  reverseLinks: false,
  failWith: undefined as Error | undefined,
  nextIssueId: 10001,
  nextLinkId: 20001,
  calls: [] as string[],
};

const isHidden = (caller: 'app' | 'user', key: string) => caller === 'user' && (jira.hidden.get(jira.currentUser)?.has(key) ?? false);
const issueBy = (idOrKey: string) => jira.issues.get(idOrKey) ?? [...jira.issues.values()].find((i) => i.key === idOrKey);
const nowIso = () => new Date().toISOString();

function issueJson(issue: FakeIssue): JiraIssue {
  const project = [...jira.projects.values()].find((p) => p.id === issue.projectId)!;
  const ref = (id: string) => ({ id, key: jira.issues.get(id)!.key });
  const issuelinks = [...jira.links.values()]
    .filter((l) => l.sourceId === issue.id || l.destinationId === issue.id)
    // Jira's issue JSON: the source issue lists the destination as outwardIssue, the destination lists the source as inwardIssue.
    .map((l) =>
      issue.id === l.sourceId
        ? { id: l.id, type: l.type, outwardIssue: ref(l.destinationId) }
        : { id: l.id, type: l.type, inwardIssue: ref(l.sourceId) },
    );
  return {
    id: issue.id,
    key: issue.key,
    fields: {
      summary: issue.summary,
      description: clone(issue.description),
      labels: [...issue.labels],
      issuetype: issue.issuetype,
      fixVersions: issue.fixVersions.map((v) => ({ name: v.name })),
      assignee: issue.assignee ? { accountId: issue.assignee } : null,
      reporter: { accountId: issue.reporter, accountType: issue.reporter === APP_USER ? 'app' : 'atlassian' },
      project: { id: project.id, key: project.key },
      updated: issue.updated,
      issuelinks,
    },
  };
}

function fakeClient(caller: 'app' | 'user') {
  const who = () => (caller === 'app' ? APP_USER : jira.currentUser);
  const track = (name: string) => {
    jira.calls.push(`${caller}:${name}`);
    if (jira.failWith) throw jira.failWith;
  };
  const client = {
    getIssue: async (idOrKey: string) => {
      track('getIssue');
      const issue = issueBy(idOrKey);
      return issue && !isHidden(caller, issue.key) ? issueJson(issue) : undefined;
    },
    searchJql: async (q: { jql: string; fields: string[]; maxResults?: number; nextPageToken?: string }) => {
      track('searchJql');
      const project = /project = "?([\w-]+)"?/.exec(q.jql)?.[1];
      const since = /updated >= -(\d+)h/.exec(q.jql);
      const cutoff = since ? Date.now() - Number(since[1]) * 3_600_000 : -Infinity;
      const all = [...jira.issues.values()]
        .filter((i) => {
          const p = [...jira.projects.values()].find((x) => x.id === i.projectId)!;
          return project === undefined || p.id === project || p.key === project;
        })
        .filter((i) => Date.parse(i.updated) >= cutoff && !isHidden(caller, i.key))
        .sort((a, b) => Number(a.id) - Number(b.id));
      const start = Number(q.nextPageToken ?? 0);
      const size = q.maxResults ?? 100;
      const page = all.slice(start, start + size);
      const more = start + size < all.length;
      return { issues: page.map(issueJson), nextPageToken: more ? String(start + size) : undefined, isLast: !more };
    },
    searchAll: async (jql: string, fields: string[]) => (await client.searchJql({ jql, fields, maxResults: 1000 })).issues,
    bulkFetch: async (keys: string[]) => {
      track('bulkFetch');
      return { issues: keys.flatMap((k) => (issueBy(k) && !isHidden(caller, issueBy(k)!.key) ? [issueJson(issueBy(k)!)] : [])) };
    },
    addComment: async (issueIdOrKey: string, body: unknown) => {
      track('addComment');
      const id = String(30000 + jira.comments.length + 1);
      jira.comments.push({ id, issueId: issueBy(issueIdOrKey)!.id, body: clone(body) });
      return { id };
    },
    createIssue: async (fields: Record<string, any>) => {
      track('createIssue');
      const project = [...jira.projects.values()].find((p) => p.id === String(fields.project?.id) || p.key === fields.project?.key);
      if (!project) throw new actualJira.JiraError(400, 'project not found');
      const type = project.issueTypes!.find((t) => t.id === fields.issuetype?.id || t.name === fields.issuetype?.name);
      if (!type) throw new actualJira.JiraError(400, 'issue type not found');
      const id = String(jira.nextIssueId++);
      const key = `${project.key}-${project.next++}`;
      jira.issues.set(id, {
        id,
        key,
        projectId: project.id,
        summary: fields.summary,
        description: clone(fields.description ?? null),
        labels: [...(fields.labels ?? [])],
        issuetype: { id: type.id, name: type.name },
        fixVersions: (fields.fixVersions ?? []).map((v: { name: string }) => ({ name: v.name })),
        assignee: fields.assignee?.accountId ?? null,
        reporter: who(),
        updated: nowIso(),
      });
      return { id, key };
    },
    createIssueLink: async (typeName: string, inwardKey: string, outwardKey: string) => {
      track('createIssueLink');
      const type = jira.linkTypes.find((t) => t.name === typeName);
      if (!type) throw new actualJira.JiraError(404, 'link type not found');
      const id = String(jira.nextLinkId++);
      // Jira makes the request's inwardIssue the source ("inward blocks outward").
      const [source, destination] = jira.reverseLinks ? [outwardKey, inwardKey] : [inwardKey, outwardKey];
      jira.links.set(id, { id, type, sourceId: issueBy(source)!.id, destinationId: issueBy(destination)!.id });
      for (const k of [inwardKey, outwardKey]) issueBy(k)!.updated = nowIso();
    },
    deleteIssueLink: async (linkId: string) => {
      track('deleteIssueLink');
      jira.links.delete(linkId);
    },
    listVersions: async (projectIdOrKey: string) => {
      track('listVersions');
      return clone(projectOf(projectIdOrKey)?.versions ?? []);
    },
    getIssueLinkTypes: async () => {
      track('getIssueLinkTypes');
      return { issueLinkTypes: clone(jira.linkTypes) };
    },
    getProject: async (idOrKey: string) => {
      track('getProject');
      const p = projectOf(idOrKey);
      return p ? clone({ id: p.id, key: p.key, name: p.name, lead: p.lead, issueTypes: p.issueTypes }) : undefined;
    },
    searchProjects: async () => {
      track('searchProjects');
      return [...jira.projects.values()].map((p) => ({ id: p.id, key: p.key, name: p.name }));
    },
    createProject: async (body: Record<string, any>) => {
      track('createProject');
      if (projectOf(body.key)) throw new actualJira.JiraError(400, 'A project with that key already exists.');
      const p = addProject(body.key, body.name, body.leadAccountId);
      return { id: Number(p.id), key: p.key };
    },
    createVersion: async (projectId: string, name: string) => {
      track('createVersion');
      const p = projectOf(projectId)!;
      const version = { id: String(40000 + p.versions.length + 1), name };
      p.versions.push(version);
      return clone(version);
    },
    getServerInfo: async () => {
      track('getServerInfo');
      return { baseUrl: jira.site };
    },
    getUsers: async (ids: string[]) => {
      track('getUsers');
      return [...new Set(ids)].flatMap((accountId) => (jira.users.has(accountId) ? [{ accountId, displayName: jira.users.get(accountId)! }] : []));
    },
    myPermissions: async (permissions: string[], _projectKey?: string) => {
      track('myPermissions');
      const held = caller === 'app' ? new Set(permissions) : (jira.permissions.get(jira.currentUser) ?? new Set<string>());
      return Object.fromEntries(permissions.map((p) => [p, held.has(p)]));
    },
    latestChangelogAuthor: async (idOrKey: string) => {
      track('latestChangelogAuthor');
      return issueBy(idOrKey)?.lastEditor;
    },
  };
  return client as unknown as import('../../src/adapters/jira').JiraClient;
}

function projectOf(idOrKey: string) {
  return jira.projects.get(idOrKey) ?? [...jira.projects.values()].find((p) => p.id === String(idOrKey));
}

export function addProject(key: string, name: string, lead = 'lead-lee'): FakeProject {
  const id = String(10000 + jira.projects.size);
  const project: FakeProject = {
    id,
    key,
    name,
    lead: { accountId: lead, displayName: jira.users.get(lead) ?? lead },
    issueTypes: [
      { id: '10010', name: 'Epic', subtask: false, hierarchyLevel: 1 },
      { id: '10011', name: 'Task', subtask: false, hierarchyLevel: 0 },
      { id: '10012', name: 'Subtask', subtask: true, hierarchyLevel: -1 },
    ],
    versions: [],
    next: 1,
  };
  jira.projects.set(key, project);
  return project;
}

/** A person edits an issue's description in Jira; returns the issue id. */
export function editDescription(key: string, find: string, replace: string, actor: string): string {
  const issue = issueBy(key)!;
  const text = JSON.stringify(issue.description);
  if (!text.includes(find)) throw new Error(`${key} does not contain "${find}"`);
  issue.description = JSON.parse(text.replace(find, replace));
  issue.updated = nowIso();
  issue.lastEditor = actor;
  return issue.id;
}

/** The app's own client, for tests that set up Jira data. */
export const appJira = fakeClient('app');

export function issueByKey(key: string) {
  return issueBy(key);
}

const redactWith = (keys: Set<string>) => (r: ArtifactRef): ArtifactRef => (r.redacted || keys.has(r.issueKey) ? r : { redacted: true });

export const fakeJiraModule = {
  ...actualJira,
  jiraClient: (caller: 'app' | 'user') => fakeClient(caller),
  appJira: fakeClient('app'),
  userJira: fakeClient('user'),
  consumerJira: fakeClient('app'),
  visibleKeys: async (keys: string[]) => {
    jira.calls.push('user:visibleKeys');
    if (jira.failWith) throw jira.failWith;
    return new Set(keys.filter((k) => issueBy(k) && !isHidden('user', k)));
  },
  redactRefs: async (refs: ArtifactRef[]) => {
    const keys = refs.flatMap((r) => (r.redacted ? [] : [r.issueKey]));
    const visible = new Set(keys.filter((k) => issueBy(k) && !isHidden('user', k)));
    const hidden = new Set(keys.filter((k) => !visible.has(k)));
    return { refs: refs.map(redactWith(visible)), hiddenCount: hidden.size };
  },
};

// ---------- reset ----------

export function resetFakes(): void {
  db.artifacts.clear();
  db.links.clear();
  db.changes.clear();
  db.evidence.clear();
  db.impacts.clear();
  db.audit.length = 0;
  db.failWith = undefined;
  kv.clear();
  queued.length = 0;
  jira.currentUser = 'priya';
  jira.issues.clear();
  jira.links.clear();
  jira.projects.clear();
  jira.comments.length = 0;
  jira.users = new Map([
    ['marco', 'Marco Rossi'],
    ['priya', 'Priya Shah'],
    ['lead-lee', 'Lee Park'],
    [APP_USER, 'Tracewright'],
  ]);
  jira.hidden.clear();
  jira.permissions = new Map([
    ['marco', new Set(['EDIT_ISSUES', 'CREATE_ISSUES', 'BROWSE_PROJECTS'])],
    ['priya', new Set(['EDIT_ISSUES', 'CREATE_ISSUES', 'BROWSE_PROJECTS', 'ADMINISTER'])],
  ]);
  jira.linkTypes = [
    { id: '10000', name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
    { id: '10003', name: 'Relates', inward: 'relates to', outward: 'relates to' },
  ];
  jira.reverseLinks = false;
  jira.failWith = undefined;
  jira.nextIssueId = 10001;
  jira.nextLinkId = 20001;
  jira.calls.length = 0;
}

/** Runs queued events through the real consumers until the queues are empty. */
export async function drain(consumers: { recompute: (e: { body: any }) => Promise<unknown>; graphSync?: (e: { body: any }) => Promise<unknown> }, max = 500) {
  const results: unknown[] = [];
  for (let n = 0; queued.length > 0; n++) {
    if (n >= max) throw new Error('queue did not drain');
    const next = queued.shift()!;
    if (next.queue === 'tw-recompute') results.push(await consumers.recompute({ body: next.body }));
    else if (next.queue === 'tw-graph-sync' && consumers.graphSync) results.push(await consumers.graphSync({ body: next.body }));
  }
  return results;
}
