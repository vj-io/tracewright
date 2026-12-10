// Status: generated, not run
// Consumer of tw-migration (900 s). If the 60 s loop gives up, the queue runs it again later,
// and hourly re-queues it while schema:version is missing.
import { migrateSchema } from '../migrations';
import { retryLater } from '../adapters/queue';

export async function runMigration(_event: { body?: unknown }) {
  const result = await migrateSchema();
  if (result.ok) return;
  console.warn(`Schema migration not finished after ${result.attempts} attempts: ${result.error}`);
  return retryLater(60);
}
