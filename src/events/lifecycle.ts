// Status: generated, not run
// Install and upgrade events start the schema migration in a consumer, which has 900 s.
import { pushMigration } from '../adapters/queue';

export async function enqueueMigration(event: { eventType?: string }): Promise<void> {
  await pushMigration(event?.eventType ?? 'lifecycle');
}
