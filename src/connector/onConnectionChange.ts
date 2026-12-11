// Status: run locally
// Connector lifecycle (API spec 5.1). An admin connects "Tracewright Evidence" in Atlassian Administration.
import { deleteGraphConnection, setGraphConnection } from '../adapters/kvs';
import { pushGraphSync } from '../adapters/queue';
import { toIso } from '../lib/time';

type ConnectionChange = { action?: string; connectionId?: string };

// The payload shape was not seen live (the connector was never connected), so the fields are read at the top level or under `payload`.
export async function onConnectionChange(event: ConnectionChange & { payload?: ConnectionChange }): Promise<void> {
  const change = event.payload ?? event;
  if (change.action === 'DELETED') {
    // Atlassian deletes the connection's graph data itself.
    await deleteGraphConnection();
    return;
  }
  if ((change.action === 'CREATED' || change.action === 'UPDATED') && change.connectionId) {
    await setGraphConnection({ connectionId: change.connectionId, connectedAt: toIso(new Date()) });
    await pushGraphSync({ type: 'resync' });
    return;
  }
  console.warn('Ignored a connection change it could not read', change.action);
}
