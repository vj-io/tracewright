// Status: run locally
// Forge KVS: settings, markers and small caches (data model section 3).
import { kvs } from '@forge/kvs';
import type { Kind, Settings, TeamContext } from '../shared/types';

export const KVS_KEYS = {
  settings: 'settings',
  schemaVersion: 'schema:version',
  graphConnection: 'graph:connection',
  benchTokenHash: 'bench:tokenHash',
  seedStatus: 'seed:status',
  lastRecompute: 'recompute:last',
  teams: (projectId: string) => `twg:teams:${projectId}`,
  pending: (issueId: string) => `pending:${issueId}`,
} as const;

// Kinds come from these labels first, then from the issue type names (engine spec 2.1).
export const DEFAULT_SETTINGS: Settings = {
  kindLabels: { requirement: 'tw-requirement', hazard: 'tw-hazard', control: 'tw-control', test: 'tw-test' },
  kindIssueTypes: {
    requirement: ['Requirement'],
    hazard: ['Hazard'],
    control: ['Risk Control'],
    test: ['Test Case', 'Test'],
  },
  severityLabels: { '1': 'tw-sev-1', '2': 'tw-sev-2', '3': 'tw-sev-3' },
  independenceRule: true,
  postImpactRecord: true,
  graphPublishProjects: [],
  protectedTerms: {},
};

/** Stored settings over the defaults, so a partial or older value still reads as complete. */
export async function getSettings(): Promise<Settings> {
  const stored = (await kvs.get<Partial<Settings>>(KVS_KEYS.settings)) ?? {};
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    kindLabels: { ...DEFAULT_SETTINGS.kindLabels, ...stored.kindLabels } as Record<Kind, string>,
    kindIssueTypes: { ...DEFAULT_SETTINGS.kindIssueTypes, ...stored.kindIssueTypes } as Record<Kind, string[]>,
    severityLabels: { ...DEFAULT_SETTINGS.severityLabels, ...stored.severityLabels },
  };
}

export async function saveSettings(settings: Settings): Promise<Settings> {
  await kvs.set(KVS_KEYS.settings, settings);
  return settings;
}

export async function getSchemaVersion(): Promise<number | null> {
  const value = await kvs.get<number>(KVS_KEYS.schemaVersion);
  return typeof value === 'number' ? value : null;
}

export async function setSchemaVersion(version: number): Promise<void> {
  await kvs.set(KVS_KEYS.schemaVersion, version);
}

/** Time of the latest unprocessed event for an issue; the panel shows "updating" while it exists. */
export async function setPending(issueId: string, atIso: string): Promise<void> {
  await kvs.set(KVS_KEYS.pending(issueId), atIso);
}

export async function getPending(issueId: string): Promise<string | undefined> {
  return kvs.get<string>(KVS_KEYS.pending(issueId));
}

export async function clearPending(issueId: string): Promise<void> {
  await kvs.delete(KVS_KEYS.pending(issueId));
}

export async function getLastRecompute(): Promise<string | undefined> {
  return kvs.get<string>(KVS_KEYS.lastRecompute);
}

export async function setLastRecompute(atIso: string): Promise<void> {
  await kvs.set(KVS_KEYS.lastRecompute, atIso);
}

export async function getBenchTokenHash(): Promise<string | undefined> {
  return kvs.get<string>(KVS_KEYS.benchTokenHash);
}

export async function setBenchTokenHash(hash: string): Promise<void> {
  await kvs.set(KVS_KEYS.benchTokenHash, hash);
}

export type SeedStatus = {
  projectId: string;
  projectKey: string;
  createdAt: string;
  issueCount: number;
  /** Seed ref (H1, R1 ...) to issue key. */
  keyMap: Record<string, string>;
  job: { state: 'running' | 'done' | 'failed'; done: number; total: number; error?: string };
  // Seeder bookkeeping, so a retried job resumes where it stopped.
  jobId?: string;
  mode?: 'new' | 'existing';
  leadAccountId?: string;
  idMap?: Record<string, string>;
  linksDone?: number;
  /** True when this site reports link ends the other way round from the app's reading. */
  linkSwap?: boolean;
};

export async function getSeedStatus(): Promise<SeedStatus | undefined> {
  return kvs.get<SeedStatus>(KVS_KEYS.seedStatus);
}

export async function setSeedStatus(status: SeedStatus): Promise<void> {
  await kvs.set(KVS_KEYS.seedStatus, status);
}

function cacheMinutes(): number {
  const n = Number(process.env.TW_TWG_CACHE_MINUTES ?? 15);
  return Number.isFinite(n) && n > 0 ? n : 15;
}

/** Cached Teamwork Graph team context; stale after TW_TWG_CACHE_MINUTES (default 15). */
export async function getTeamCache(
  projectId: string,
  now: Date,
): Promise<{ context: TeamContext; stale: boolean } | undefined> {
  const context = await kvs.get<TeamContext>(KVS_KEYS.teams(projectId));
  if (!context) return undefined;
  const ageMs = now.getTime() - new Date(context.fetchedAt).getTime();
  return { context, stale: !(ageMs <= cacheMinutes() * 60_000) };
}

export async function setTeamCache(projectId: string, context: TeamContext): Promise<void> {
  await kvs.set(KVS_KEYS.teams(projectId), context);
}

export type GraphConnection = { connectionId: string; connectedAt: string };

export async function getGraphConnection(): Promise<GraphConnection | undefined> {
  return kvs.get<GraphConnection>(KVS_KEYS.graphConnection);
}

export async function setGraphConnection(connection: GraphConnection): Promise<void> {
  await kvs.set(KVS_KEYS.graphConnection, connection);
}

export async function deleteGraphConnection(): Promise<void> {
  await kvs.delete(KVS_KEYS.graphConnection);
}
