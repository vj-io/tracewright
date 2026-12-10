// Status: run locally
// Jira REST v3 calls (API spec 6.1), each available as the app or as the calling user.
// Background functions compute as the app; everything shown to a person is filtered as that person.
import api, { route, type RequestInit, type Route } from '@forge/api';
import type { ArtifactRef } from '../shared/types';
import { AppError } from '../lib/envelope';

export type Caller = 'app' | 'user';

export class JiraError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`Jira answered ${status}`);
    this.name = 'JiraError';
  }
}

/** Raised inside consumers when Jira keeps answering 429; the consumer hands the delay to the queue. */
export class JiraRateLimitError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super(`Jira rate limit, retry after ${retryAfterSeconds} s`);
    this.name = 'JiraRateLimitError';
  }
}

type ClientOptions = {
  /** Only consumers retry: they have 900 s. Resolvers and actions answer RATE_LIMITED at once. */
  retryOn429?: boolean;
  maxAttempts?: number;
  /** Longer waits are not slept through; they go back to the queue as a retry. */
  maxSleepSeconds?: number;
  sleep?: (ms: number) => Promise<void>;
};

export type JiraIssue = { id: string; key: string; self?: string; fields: Record<string, any> };
export type JiraProject = {
  id: string;
  key: string;
  name: string;
  lead?: { accountId: string; displayName?: string };
  issueTypes?: { id: string; name: string; subtask?: boolean; hierarchyLevel?: number }[];
};

const PERMISSION_CHUNK = 100;
const DEFAULT_RETRY_AFTER_SECONDS = 5;

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function retryAfterSeconds(header: string | null): number {
  const n = Number(header);
  return Number.isFinite(n) && n > 0 ? Math.ceil(n) : DEFAULT_RETRY_AFTER_SECONDS;
}

export function jiraClient(caller: Caller, options: ClientOptions = {}) {
  const { retryOn429 = false, maxAttempts = 3, maxSleepSeconds = 30, sleep = realSleep } = options;

  const request = (url: Route, init?: RequestInit) =>
    (caller === 'app' ? api.asApp() : api.asUser()).requestJira(url, init);

  async function send(url: Route, init?: RequestInit): Promise<Awaited<ReturnType<typeof request>>> {
    for (let attempt = 1; ; attempt++) {
      const res = await request(url, init);
      if (res.status !== 429) return res;
      const wait = retryAfterSeconds(res.headers.get('retry-after'));
      if (!retryOn429) throw new AppError('RATE_LIMITED', 'Jira is busy right now. Try again in a moment.');
      if (attempt >= maxAttempts || wait > maxSleepSeconds) throw new JiraRateLimitError(wait);
      await sleep(wait * 1000);
    }
  }

  async function call<T>(url: Route, init?: RequestInit, allow404 = false): Promise<T | undefined> {
    const res = await send(url, init);
    if (allow404 && res.status === 404) return undefined;
    if (!res.ok) throw new JiraError(res.status, (await res.text()).slice(0, 500));
    if (res.status === 204) return undefined;
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T | undefined;
  }

  const post = (body: unknown): RequestInit => ({
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  const client = {
    // The field list of API spec 6.1 plus `updated` (the change time and the hourly sweep), written
    // into the template so route() does not escape the commas.
    getIssue: (idOrKey: string) =>
      call<JiraIssue>(
        route`/rest/api/3/issue/${idOrKey}?fields=summary,description,labels,issuetype,fixVersions,assignee,reporter,issuelinks,project,updated`,
        undefined,
        true,
      ),

    searchJql: async (q: { jql: string; fields: string[]; maxResults?: number; nextPageToken?: string }) =>
      (await call<{ issues: JiraIssue[]; nextPageToken?: string; isLast?: boolean }>(
        route`/rest/api/3/search/jql`,
        post({ jql: q.jql, fields: q.fields, maxResults: q.maxResults ?? 100, nextPageToken: q.nextPageToken }),
      )) ?? { issues: [] },

    /** Every page of a search. Re-index jobs page one event per call instead (architecture 7). */
    searchAll: async (jql: string, fields: string[]): Promise<JiraIssue[]> => {
      const all: JiraIssue[] = [];
      let nextPageToken: string | undefined;
      do {
        const page = await client.searchJql({ jql, fields, nextPageToken });
        all.push(...page.issues);
        nextPageToken = page.isLast ? undefined : page.nextPageToken;
      } while (nextPageToken);
      return all;
    },

    /** At most 100 ids or keys; issues the caller cannot see are left out of `issues`. */
    bulkFetch: async (issueIdsOrKeys: string[], fields: string[] = ['key']) =>
      (await call<{ issues: JiraIssue[]; issueErrors?: unknown[] }>(
        route`/rest/api/3/issue/bulkfetch`,
        post({ issueIdsOrKeys, fields }),
      )) ?? { issues: [] },

    /** `body` is an Atlassian Document Format document. */
    addComment: async (issueIdOrKey: string, body: unknown) =>
      (await call<{ id: string }>(route`/rest/api/3/issue/${issueIdOrKey}/comment`, post({ body })))!,

    createIssue: async (fields: Record<string, unknown>) =>
      (await call<{ id: string; key: string }>(route`/rest/api/3/issue`, post({ fields })))!,

    /** Jira answers 201 with no body; read the link id back from the issue. */
    createIssueLink: async (typeName: string, inwardKey: string, outwardKey: string) => {
      await call(route`/rest/api/3/issueLink`, post({ type: { name: typeName }, inwardIssue: { key: inwardKey }, outwardIssue: { key: outwardKey } }));
    },

    listVersions: async (projectIdOrKey: string) =>
      (await call<{ id: string; name: string }[]>(route`/rest/api/3/project/${projectIdOrKey}/versions`)) ?? [],

    getIssueLinkTypes: async () =>
      (await call<{ issueLinkTypes: { id: string; name: string; inward: string; outward: string }[] }>(
        route`/rest/api/3/issueLinkType`,
      )) ?? { issueLinkTypes: [] },

    getProject: (idOrKey: string) =>
      call<JiraProject>(route`/rest/api/3/project/${idOrKey}`, undefined, true),

    /** Projects the caller can browse, first 100 by name. */
    searchProjects: async () =>
      ((await call<{ values: JiraProject[] }>(route`/rest/api/3/project/search?maxResults=100&orderBy=name`)) ?? { values: [] })
        .values,

    /** Display names for account ids, 50 per call; unknown ids are left out. */
    getUsers: async (accountIds: string[]) => {
      const unique = [...new Set(accountIds)];
      const users: { accountId: string; displayName: string }[] = [];
      for (let i = 0; i < unique.length; i += 50) {
        const params = new URLSearchParams(unique.slice(i, i + 50).map((id) => ['accountId', id]));
        params.set('maxResults', '50');
        const page = await call<{ values: { accountId: string; displayName: string }[] }>(route`/rest/api/3/user/bulk?${params}`);
        users.push(...(page?.values ?? []));
      }
      return users;
    },

    /** Whether the caller holds each permission, in a project when a key is given. */
    myPermissions: async (permissions: string[], projectKey?: string) => {
      const params = new URLSearchParams({ permissions: permissions.join(',') });
      if (projectKey) params.set('projectKey', projectKey);
      const res = await call<{ permissions: Record<string, { havePermission: boolean }> }>(route`/rest/api/3/mypermissions?${params}`);
      return Object.fromEntries(permissions.map((p) => [p, res?.permissions?.[p]?.havePermission === true]));
    },

    /** Author of the latest changelog entry, for events that do not name the user. */
    latestChangelogAuthor: async (issueIdOrKey: string): Promise<string | undefined> => {
      type Page = { total?: number; values?: { author?: { accountId?: string } }[] };
      const first = await call<Page>(route`/rest/api/3/issue/${issueIdOrKey}/changelog?maxResults=1`, undefined, true);
      const total = first?.total ?? 0;
      if (total <= 1) return first?.values?.[0]?.author?.accountId;
      const last = await call<Page>(route`/rest/api/3/issue/${issueIdOrKey}/changelog?startAt=${total - 1}&maxResults=1`, undefined, true);
      return last?.values?.[0]?.author?.accountId;
    },

    deleteIssueLink: async (linkId: string) => {
      await call(route`/rest/api/3/issueLink/${linkId}`, { method: 'DELETE' });
    },

    createProject: async (body: Record<string, unknown>) =>
      (await call<{ id: number | string; key: string }>(route`/rest/api/3/project`, post(body)))!,

    createVersion: async (projectId: string, name: string) =>
      (await call<{ id: string; name: string }>(route`/rest/api/3/version`, post({ projectId: Number(projectId), name })))!,

    /** Site base URL, for links built in background functions that have no product context. */
    getServerInfo: async () => (await call<{ baseUrl: string }>(route`/rest/api/3/serverInfo`))!,
  };
  return client;
}

export type JiraClient = ReturnType<typeof jiraClient>;

/** One paragraph per non-empty line of the plain-text record. */
export function textToAdf(text: string, opts: { firstLineHeading?: boolean } = {}) {
  return {
    type: 'doc',
    version: 1,
    content: text
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line, i) =>
        i === 0 && opts.firstLineHeading
          ? { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: line }] }
          : { type: 'paragraph', content: [{ type: 'text', text: line }] },
      ),
  };
}

/** The first standard (not sub-task, not epic) issue type of a project, Task when it has one. */
export function standardIssueType(project: JiraProject) {
  const standard = (project.issueTypes ?? []).filter((t) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
  const type = standard.find((t) => t.name === 'Task') ?? standard[0];
  if (!type) throw new AppError('VALIDATION', `Project ${project.key} has no standard issue type to create issues with.`);
  return type;
}

/** The fields getIssue asks for, for searches that should return the same shape. */
export const ISSUE_FIELDS = ['summary', 'description', 'labels', 'issuetype', 'fixVersions', 'assignee', 'reporter', 'issuelinks', 'project', 'updated'];

export const appJira = jiraClient('app');
export const userJira = jiraClient('user');
/** For queue consumers only: retries 429 with Retry-After. */
export const consumerJira = jiraClient('app', { retryOn429: true });

/**
 * Which of these keys the calling user can see, asked as that user in chunks of 100.
 * Uses bulk fetch rather than `key in (...)` JQL, because JQL rejects the whole query when one
 * key is unknown or hidden, which is exactly the case this filter exists for.
 */
export async function visibleKeys(keys: string[], client: JiraClient = userJira): Promise<Set<string>> {
  const unique = [...new Set(keys)];
  const visible = new Set<string>();
  for (let i = 0; i < unique.length; i += PERMISSION_CHUNK) {
    const { issues } = await client.bulkFetch(unique.slice(i, i + PERMISSION_CHUNK));
    for (const issue of issues) visible.add(issue.key);
  }
  return visible;
}

/** Replaces refs the user cannot see with `{ redacted: true }`. hiddenCount counts distinct hidden keys. */
export async function redactRefs(
  refs: ArtifactRef[],
  client: JiraClient = userJira,
): Promise<{ refs: ArtifactRef[]; hiddenCount: number }> {
  const keys = refs.flatMap((r) => (r.redacted ? [] : [r.issueKey]));
  if (keys.length === 0) return { refs, hiddenCount: 0 };
  const visible = await visibleKeys(keys, client);
  const hidden = new Set(keys.filter((k) => !visible.has(k)));
  return {
    refs: refs.map((r) => (r.redacted || visible.has(r.issueKey) ? r : { redacted: true })),
    hiddenCount: hidden.size,
  };
}
