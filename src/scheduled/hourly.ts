// Status: generated, not run
// Hourly: queue pushes only. The upgraded event fires only on major versions, so this is also how
// a missing schema or a later migration reaches an install. The sweep for missed Jira events is T29.
import { getGraphConnection, getSchemaVersion } from '../adapters/kvs';
import { pushGraphSync, pushMigration } from '../adapters/queue';
import { SCHEMA_VERSION } from '../migrations';

export async function hourly(): Promise<void> {
  const version = await getSchemaVersion();
  if (version === null || version < SCHEMA_VERSION) {
    await pushMigration('hourly');
    return;
  }
  // Retries runs left pending by a failed publish.
  if (await getGraphConnection()) await pushGraphSync({ type: 'evidence' });
}
