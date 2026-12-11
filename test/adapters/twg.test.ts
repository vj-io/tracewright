// Status: run locally
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const graph = vi.hoisted(() => ({ handler: vi.fn(), sent: [] as { query: string; variables: any; operationName: string }[] }));

vi.mock('@forge/api', () => {
  const api = {
    asUser: () => ({
      requestTeamworkGraph: async (query: string, variables: unknown, operationName: string) => {
        graph.sent.push({ query, variables, operationName });
        return graph.handler(operationName, variables);
      },
    }),
  };
  return { default: api, ...api };
});

import { TWG_MAX_CALLS_PER_VIEW, getTeamContext } from '../../src/adapters/twg';

const now = new Date('2026-12-19T06:00:00Z');
const http = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body });
const edges = (nodes: unknown[]) => ({ edges: nodes.map((node) => ({ node })), pageInfo: { hasNextPage: false } });
const team = (n: number) => ({ __typename: 'AtlassianTeam', id: `ari:cloud:identity::team/t${n}`, displayName: `Team ${n}` });
const user = (id: string) => ({ __typename: 'AtlassianUser', id: `ari:cloud:identity::user/${id}` });

beforeEach(() => {
  graph.sent.length = 0;
  graph.handler.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe('Teamwork Graph adapter', () => {
  it('maps an exception to unavailable and never throws', async () => {
    graph.handler.mockRejectedValue(new Error('socket hang up'));
    const ctx = await getTeamContext({ spaceAri: 'ari:cloud:jira:c:project/10000', now });
    expect(ctx.status).toBe('unavailable');
    expect(ctx.reason).toContain('socket hang up');
    expect(ctx.fetchedAt).toBe('2026-12-19T06:00:00Z');
  });

  it('maps zero edges to empty', async () => {
    graph.handler.mockResolvedValue(http({ data: { atlassianTeamsBySpace: edges([]) } }));
    const ctx = await getTeamContext({ spaceAri: 'ari:cloud:jira:c:project/10000', now });
    expect(ctx).toMatchObject({ status: 'empty', teams: [], members: [] });
  });

  it('maps a non-empty errors array to unavailable', async () => {
    graph.handler.mockResolvedValue(http({ data: null, errors: [{ message: 'Not permitted' }] }));
    const ctx = await getTeamContext({ spaceAri: 'ari:cloud:jira:c:project/10000', now });
    expect(ctx.status).toBe('unavailable');
    expect(ctx.reason).toContain('Not permitted');
  });

  it('maps an HTTP error to unavailable', async () => {
    graph.handler.mockResolvedValue(http({}, 403));
    expect((await getTeamContext({ spaceAri: 'a', now })).status).toBe('unavailable');
  });

  it('skips every call when TW_TWG_ENABLED is false', async () => {
    vi.stubEnv('TW_TWG_ENABLED', 'false');
    const ctx = await getTeamContext({ spaceAri: 'a', now });
    expect(ctx.status).toBe('skipped');
    expect(graph.sent).toHaveLength(0);
  });

  it('returns ok with members, and sends named operations with first: 25', async () => {
    graph.handler.mockImplementation(async (op: string) =>
      op === 'tracewright_teamsBySpace'
        ? http({ data: { atlassianTeamsBySpace: edges([team(1), null]) } })
        : http({ data: { atlassianTeamMembers: edges([user('acc-1'), user('acc-2'), { __typename: 'AtlassianTeam', id: 'x' }]) } }),
    );
    const ctx = await getTeamContext({
      spaceAri: 'ari:cloud:jira:c:project/10000',
      now,
      resolveNames: async (ids) => new Map(ids.map((id) => [id, `Name ${id}`])),
    });
    expect(ctx.status).toBe('ok');
    expect(ctx.teams).toEqual([{ id: 'ari:cloud:identity::team/t1', name: 'Team 1' }]);
    expect(ctx.members).toEqual([
      { accountId: 'acc-1', displayName: 'Name acc-1' },
      { accountId: 'acc-2', displayName: 'Name acc-2' },
    ]);
    for (const sent of graph.sent) {
      expect(sent.operationName).toMatch(/^tracewright_/);
      expect(sent.query).toMatch(new RegExp(`^query ${sent.operationName}\\(`));
      expect(sent.query).toContain('first: 25');
      expect(sent.query).not.toMatch(/first: (?!25\b)\d+/);
    }
  });

  it('stays within 6 calls per view however many teams there are', async () => {
    graph.handler.mockImplementation(async (op: string) =>
      op === 'tracewright_teamsBySpace'
        ? http({ data: { atlassianTeamsBySpace: edges(Array.from({ length: 25 }, (_, i) => team(i))) } })
        : http({ data: { atlassianTeamMembers: edges([user('acc-1')]) } }),
    );
    const ctx = await getTeamContext({ spaceAri: 'a', now });
    expect(ctx.status).toBe('ok');
    // Only the teams whose members were read are named in the banner.
    expect(ctx.teams.map((t) => t.name)).toEqual(['Team 0', 'Team 1', 'Team 2', 'Team 3']);
    expect(ctx.members).toEqual([{ accountId: 'acc-1', displayName: 'acc-1' }]);
    expect(graph.sent.length).toBeLessThanOrEqual(TWG_MAX_CALLS_PER_VIEW);
  });

  it('falls back to the teams of the item owner when the space has none', async () => {
    graph.handler.mockImplementation(async (op: string) => {
      if (op === 'tracewright_teamsBySpace') return http({ data: { atlassianTeamsBySpace: edges([]) } });
      if (op === 'tracewright_userTeams') return http({ data: { atlassianUserInTeams: edges([team(7)]) } });
      return http({ data: { atlassianTeamMembers: edges([user('acc-9')]) } });
    });
    const ctx = await getTeamContext({ spaceAri: 'a', ownerAri: 'ari:cloud:identity::user/owner', now });
    expect(ctx.status).toBe('ok');
    expect(graph.sent.map((s) => s.operationName)).toEqual([
      'tracewright_teamsBySpace',
      'tracewright_userTeams',
      'tracewright_teamMembers',
    ]);
    expect(graph.sent[1].variables).toEqual({ userId: 'ari:cloud:identity::user/owner' });
  });

  it('reports empty when teams have no members', async () => {
    graph.handler.mockImplementation(async (op: string) =>
      op === 'tracewright_teamsBySpace'
        ? http({ data: { atlassianTeamsBySpace: edges([team(1)]) } })
        : http({ data: { atlassianTeamMembers: edges([]) } }),
    );
    const ctx = await getTeamContext({ spaceAri: 'a', now });
    expect(ctx.status).toBe('empty');
    expect(ctx.teams).toHaveLength(1);
  });
});
