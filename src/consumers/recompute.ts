// Status: generated, not run
// PHASE-2 STUB. The recompute consumer is wired to the engine in phase 2. Until then it accepts
// the event and does nothing, and never throws.
import { fail } from '../lib/envelope';

export async function recompute(_event: { body?: unknown }) {
  return fail('INTERNAL', 'recompute is not wired yet (phase 2).');
}
