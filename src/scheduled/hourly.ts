// Status: generated, not run
// Hourly: queue pushes only. The upgraded event fires only on major versions, so this is also how
// a missing schema or a later migration reaches an install. Then a sweep for missed Jira events.
import { appJira } from '../adapters/jira';
import { getGraphConnection, getSchemaVersion, getSettings } from '../adapters/kvs';
import { pushGraphSync, pushMigration, pushRecompute, type RecomputeEvent } from '../adapters/queue';
import * as sql from '../adapters/sql';
import { kindOf } from '../engine';
import { SCHEMA_VERSION } from '../migrations';

/** At most this many issue events per hour, so a burst never floods the recompute queue. */
export const SWEEP_MAX_EVENTS = 200;
const SWEEP_WINDOW_HOURS = 2;

export async function hourly(): Promise<void> {
  const version = await getSchemaVersion();
  if (version === null || version < SCHEMA_VERSION) {
    await pushMigration('hourly');
    return;
  }
  // Retries runs left pending by a failed publish.
  if (await getGraphConnection()) await pushGraphSync({ type: 'evidence' });
  try {
    await sweep();
  } catch (error) {
    console.error('The hourly sweep stopped', error);
  }
}

const seconds = (iso: string) => Math.floor(Date.parse(iso) / 1000);

/**
 * Issue events Jira did not deliver (architecture 8): issues of tracked projects updated in the last
 * two hours whose Jira `updated` is newer than tw_artifact.updated_at, and newly labelled issues not
 * yet registered. Compared in whole seconds, because stored times keep no milliseconds.
 */
export async function sweep(): Promise<number> {
  const settings = await getSettings();
  let budget = SWEEP_MAX_EVENTS;
  for (const { projectId } of await sql.listProjects()) {
    if (budget <= 0) break;
    if (!/^\d+$/.test(projectId)) continue; // ids are numeric; nothing else reaches JQL
    const { issues } = await appJira.searchJql({
      jql: `project = ${projectId} AND updated >= -${SWEEP_WINDOW_HOURS}h ORDER BY updated DESC`,
      fields: ['updated', 'labels', 'issuetype'],
      maxResults: Math.min(100, budget),
    });
    const stored = new Map((await sql.getArtifacts(issues.map((i) => String(i.id)))).map((a) => [a.issueId, a]));
    const missed: RecomputeEvent[] = issues
      .filter((i) => {
        const known = stored.get(String(i.id));
        if (known) return seconds(i.fields.updated) > seconds(known.updatedAt);
        return kindOf({ labels: i.fields.labels ?? [], issueTypeName: i.fields.issuetype?.name }, settings).kind !== null;
      })
      .slice(0, budget)
      .map((i) => ({ type: 'issue', issueId: String(i.id), eventType: 'tracewright:sweep' }));
    budget -= missed.length;
    if (missed.length) await pushRecompute(missed);
  }
  return SWEEP_MAX_EVENTS - budget;
}
