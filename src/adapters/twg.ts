// Status: run locally
// Teamwork Graph read: teams linked to a space and their members, to suggest reviewers.
// Called only from UI resolvers, as the user (ER-04). Never throws: every outcome is a status (ER-03).
import api from '@forge/api';
import type { TeamContext } from '../shared/types';
import { toIso } from '../lib/time';

/** A larger page is an error in this API. */
export const TWG_PAGE_SIZE = 25;
/** Throttled calls can look like empty results, so one view makes few calls (architecture 7). */
export const TWG_MAX_CALLS_PER_VIEW = 6;
/** One space query plus members of up to four teams; the sixth call is kept for the owner fallback. */
const MAX_TEAMS_FOR_MEMBERS = 4;

type Query = { name: string; text: string };

// Operations are always named: unnamed ones are reported to fail with HTTP 200.
export const QUERIES = {
  teamsBySpace: {
    name: 'tracewright_teamsBySpace',
    text: `query tracewright_teamsBySpace($spaceAri: ID!) {
  atlassianTeamsBySpace(spaceAri: $spaceAri, first: ${TWG_PAGE_SIZE}) {
    edges { node { __typename ... on AtlassianTeam { id displayName } } }
    pageInfo { hasNextPage endCursor }
  }
}`,
  },
  teamMembers: {
    name: 'tracewright_teamMembers',
    text: `query tracewright_teamMembers($teamAri: ID!) {
  atlassianTeamMembers(teamAri: $teamAri, first: ${TWG_PAGE_SIZE}) {
    edges { node { __typename ... on AtlassianUser { id } } }
    pageInfo { hasNextPage endCursor }
  }
}`,
  },
  userTeams: {
    name: 'tracewright_userTeams',
    text: `query tracewright_userTeams($userId: ID!) {
  atlassianUserInTeams(userId: $userId, first: ${TWG_PAGE_SIZE}) {
    edges { node { __typename ... on AtlassianTeam { id displayName } } }
    pageInfo { hasNextPage endCursor }
  }
}`,
  },
} satisfies Record<string, Query>;

/** ARI formats are to be confirmed in spike S4. */
export const jiraProjectAri = (cloudId: string, projectId: string) => `ari:cloud:jira:${cloudId}:project/${projectId}`;
export const userAri = (accountId: string) => `ari:cloud:identity::user/${accountId}`;

type Edge = { node: { __typename?: string; id?: string; displayName?: string } | null };
type Connection = { edges?: Edge[] } | null | undefined;

export type TeamContextInput = {
  spaceAri: string;
  /** The item owner, used through atlassianUserInTeams when the space has no teams. */
  ownerAri?: string;
  now: Date;
  /** Display names come from Jira, because the user node selection is only `id`. */
  resolveNames?: (accountIds: string[]) => Promise<Map<string, string>>;
};

export function twgEnabled(): boolean {
  return process.env.TW_TWG_ENABLED !== 'false';
}

export async function getTeamContext(input: TeamContextInput): Promise<TeamContext> {
  const fetchedAt = toIso(input.now);
  const result = (status: TeamContext['status'], extra: Partial<TeamContext> = {}): TeamContext => ({
    status,
    teams: [],
    members: [],
    fetchedAt,
    ...extra,
  });
  if (!twgEnabled()) return result('skipped', { reason: 'Teamwork Graph reads are turned off for this site.' });

  let calls = 0;
  async function run(query: Query, variables: Record<string, string>): Promise<Record<string, Connection>> {
    if (calls >= TWG_MAX_CALLS_PER_VIEW) throw new Error('call budget for this view used up');
    calls += 1;
    const res = await api.asUser().requestTeamworkGraph(query.text, variables, query.name);
    if (!res.ok) throw new Error(`Teamwork Graph answered HTTP ${res.status}`);
    const body = await res.json();
    if (Array.isArray(body?.errors) && body.errors.length > 0) {
      throw new Error(`Teamwork Graph error: ${body.errors[0]?.message ?? 'unknown'}`);
    }
    return body?.data ?? {};
  }

  try {
    const space = await run(QUERIES.teamsBySpace, { spaceAri: input.spaceAri });
    let teams = nodesOf(space.atlassianTeamsBySpace, 'AtlassianTeam');
    if (teams.length === 0 && input.ownerAri) {
      const owner = await run(QUERIES.userTeams, { userId: input.ownerAri });
      teams = nodesOf(owner.atlassianUserInTeams, 'AtlassianTeam');
    }
    // Only the teams whose members are read; they are the ones the banner names.
    const teamList = teams.slice(0, MAX_TEAMS_FOR_MEMBERS).map((t) => ({ id: t.id, name: t.displayName ?? t.id }));
    if (teamList.length === 0) {
      return result('empty', { reason: 'No teams are linked to this space, or a graph scope was not granted.' });
    }

    const accountIds: string[] = [];
    for (const team of teamList) {
      const data = await run(QUERIES.teamMembers, { teamAri: team.id });
      for (const u of nodesOf(data.atlassianTeamMembers, 'AtlassianUser')) {
        const accountId = u.id.slice(u.id.lastIndexOf('/') + 1);
        if (!accountIds.includes(accountId)) accountIds.push(accountId);
      }
    }
    if (accountIds.length === 0) return result('empty', { teams: teamList, reason: 'The linked teams have no members.' });

    const names = input.resolveNames ? await input.resolveNames(accountIds) : new Map<string, string>();
    const members = accountIds.map((accountId) => ({ accountId, displayName: names.get(accountId) ?? accountId }));
    return result('ok', { teams: teamList, members });
  } catch (error) {
    return result('unavailable', { reason: error instanceof Error ? error.message : String(error) });
  }
}

/** Nodes of one type; null nodes (reported for hidden items) and other types are dropped. */
function nodesOf(connection: Connection, typename: string): { id: string; displayName?: string }[] {
  return (connection?.edges ?? []).flatMap((e) =>
    e?.node && e.node.__typename === typename && e.node.id ? [{ id: e.node.id, displayName: e.node.displayName }] : [],
  );
}
