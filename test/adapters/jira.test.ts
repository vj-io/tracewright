// Status: run locally
import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ app: [] as unknown[][], user: [] as unknown[][], queue: [] as unknown[] }));

vi.mock('@forge/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@forge/api')>();
  const reply = async () => {
    const next = calls.queue.shift();
    if (!next) throw new Error('test ran out of responses');
    return next;
  };
  const api = {
    asApp: () => ({ requestJira: (...args: unknown[]) => (calls.app.push(args), reply()) }),
    asUser: () => ({ requestJira: (...args: unknown[]) => (calls.user.push(args), reply()) }),
  };
  return { ...actual, default: api };
});

import { AppError } from '../../src/lib/envelope';
import { JiraRateLimitError, jiraClient, redactRefs, visibleKeys } from '../../src/adapters/jira';
import type { ArtifactRef } from '../../src/shared/types';

function response(status: number, body: unknown = {}, headers: Record<string, string> = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

const urlOf = (args: unknown[]) => (args[0] as { value: string }).value;
const bodyOf = (args: unknown[]) => JSON.parse((args[1] as { body: string }).body);

beforeEach(() => {
  calls.app.length = 0;
  calls.user.length = 0;
  calls.queue.length = 0;
});

describe('Jira adapter: 429 handling', () => {
  it('retries inside consumers after the Retry-After delay', async () => {
    const sleep = vi.fn(async () => undefined);
    const jira = jiraClient('app', { retryOn429: true, sleep });
    calls.queue.push(response(429, {}, { 'retry-after': '2' }), response(200, { id: '10008', key: 'VENT-8', fields: {} }));
    const issue = await jira.getIssue('VENT-8');
    expect(issue?.key).toBe('VENT-8');
    expect(sleep).toHaveBeenCalledWith(2000);
    expect(calls.app).toHaveLength(2);
  });

  it('hands a long wait back to the queue instead of sleeping', async () => {
    const sleep = vi.fn(async () => undefined);
    const jira = jiraClient('app', { retryOn429: true, sleep });
    calls.queue.push(response(429, {}, { 'retry-after': '120' }));
    await expect(jira.getIssue('VENT-8')).rejects.toMatchObject({ name: 'JiraRateLimitError', retryAfterSeconds: 120 });
    expect(sleep).not.toHaveBeenCalled();
  });

  it('gives up after three attempts with the last delay', async () => {
    const jira = jiraClient('app', { retryOn429: true, sleep: async () => undefined });
    calls.queue.push(
      response(429, {}, { 'retry-after': '1' }),
      response(429, {}, { 'retry-after': '1' }),
      response(429, {}, { 'retry-after': '7' }),
    );
    const error = await jira.getIssue('VENT-8').catch((e) => e);
    expect(error).toBeInstanceOf(JiraRateLimitError);
    expect(error.retryAfterSeconds).toBe(7);
    expect(calls.app).toHaveLength(3);
  });

  it('does not retry outside consumers', async () => {
    const jira = jiraClient('user');
    calls.queue.push(response(429, {}, { 'retry-after': '1' }));
    const error = await jira.getIssue('VENT-8').catch((e) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error.code).toBe('RATE_LIMITED');
    expect(calls.user).toHaveLength(1);
  });
});

describe('Jira adapter: requests', () => {
  it('asks for the API spec 6.1 field list and answers undefined for 404', async () => {
    const jira = jiraClient('app');
    calls.queue.push(response(404));
    expect(await jira.getIssue('10008')).toBeUndefined();
    expect(urlOf(calls.app[0])).toBe(
      '/rest/api/3/issue/10008?fields=summary,description,labels,issuetype,fixVersions,assignee,reporter,issuelinks,project,updated',
    );
  });

  it('pages through search/jql with nextPageToken', async () => {
    const jira = jiraClient('app');
    calls.queue.push(
      response(200, { issues: [{ id: '1', key: 'VENT-1' }], nextPageToken: 'p2' }),
      response(200, { issues: [{ id: '2', key: 'VENT-2' }], isLast: true }),
    );
    const issues = await jira.searchAll('project = VENT', ['summary']);
    expect(issues.map((i) => i.key)).toEqual(['VENT-1', 'VENT-2']);
    expect(urlOf(calls.app[0])).toBe('/rest/api/3/search/jql');
    expect(bodyOf(calls.app[1])).toMatchObject({ jql: 'project = VENT', nextPageToken: 'p2', fields: ['summary'] });
  });

  it('throws JiraError with the status for other failures', async () => {
    const jira = jiraClient('app');
    calls.queue.push(response(500, { errorMessages: ['boom'] }));
    await expect(jira.getIssueLinkTypes()).rejects.toMatchObject({ name: 'JiraError', status: 500 });
  });
});

describe('permission filter', () => {
  const ref = (issueKey: string): ArtifactRef => ({
    redacted: false,
    issueKey,
    kind: 'requirement',
    title: `Title of ${issueKey}`,
    revision: 1,
    effSeverity: 1,
    url: `https://example.atlassian.net/browse/${issueKey}`,
  });

  it('redacts the one item a user cannot see out of three', async () => {
    calls.queue.push(response(200, { issues: [{ id: '1', key: 'VENT-1' }, { id: '3', key: 'VENT-3' }], issueErrors: [] }));
    const { refs, hiddenCount } = await redactRefs([ref('VENT-1'), ref('VENT-2'), ref('VENT-3')]);
    expect(hiddenCount).toBe(1);
    expect(refs[1]).toEqual({ redacted: true });
    expect(refs.filter((r) => r.redacted)).toHaveLength(1);
    // Asked as the user, never as the app.
    expect(calls.app).toHaveLength(0);
    expect(calls.user).toHaveLength(1);
    expect(urlOf(calls.user[0])).toBe('/rest/api/3/issue/bulkfetch');
  });

  it('asks in chunks of 100 and counts each hidden key once', async () => {
    const keys = Array.from({ length: 150 }, (_, i) => `VENT-${i + 1}`);
    calls.queue.push(
      response(200, { issues: keys.slice(0, 100).map((key) => ({ key })) }),
      response(200, { issues: keys.slice(100, 149).map((key) => ({ key })) }),
    );
    const visible = await visibleKeys([...keys, 'VENT-1']);
    expect(visible.size).toBe(149);
    expect(calls.user.map((c) => bodyOf(c).issueIdsOrKeys.length)).toEqual([100, 50]);
  });

  it('keeps already redacted refs and makes no call when there is nothing to check', async () => {
    const { refs, hiddenCount } = await redactRefs([{ redacted: true }]);
    expect(refs).toEqual([{ redacted: true }]);
    expect(hiddenCount).toBe(0);
    expect(calls.user).toHaveLength(0);
  });
});

describe('Jira adapter: phase-2 calls', () => {
  it('asks for display names in one bulk call with repeated accountId parameters', async () => {
    calls.queue.push(response(200, { values: [{ accountId: 'a', displayName: 'Marco' }] }));
    const users = await jiraClient('user').getUsers(['a', 'b', 'a']);
    expect(users).toEqual([{ accountId: 'a', displayName: 'Marco' }]);
    expect(urlOf(calls.user[0])).toBe('/rest/api/3/user/bulk?accountId=a&accountId=b&maxResults=50');
  });

  it('reads my permissions for a project and treats a missing entry as no permission', async () => {
    calls.queue.push(response(200, { permissions: { EDIT_ISSUES: { havePermission: true } } }));
    const perms = await jiraClient('user').myPermissions(['EDIT_ISSUES', 'ADMINISTER'], 'VENT');
    expect(perms).toEqual({ EDIT_ISSUES: true, ADMINISTER: false });
    expect(urlOf(calls.user[0])).toBe('/rest/api/3/mypermissions?permissions=EDIT_ISSUES%2CADMINISTER&projectKey=VENT');
  });

  it('finds the author of the latest changelog entry with a second call for the last page', async () => {
    calls.queue.push(
      response(200, { total: 3, values: [{ author: { accountId: 'first' } }] }),
      response(200, { total: 3, values: [{ author: { accountId: 'marco' } }] }),
    );
    expect(await jiraClient('app').latestChangelogAuthor('10008')).toBe('marco');
    expect(urlOf(calls.app[1])).toBe('/rest/api/3/issue/10008/changelog?startAt=2&maxResults=1');
  });
});
