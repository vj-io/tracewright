// Status: generated, not run
// PHASE-2 STUBS for the six Rovo actions. Each answers a well-formed INTERNAL result and never throws.
import { fail } from '../lib/envelope';

const notWired = (action: string) => async (_payload?: unknown, _context?: unknown) =>
  fail('INTERNAL', `The ${action} action is not wired yet (phase 2).`);

export const actGetImpactCone = notWired('get-impact-cone');
export const actListOpenProof = notWired('list-open-proof');
export const actGetReleaseReadiness = notWired('get-release-readiness');
export const actExplainTrace = notWired('explain-trace');
export const actPlanReverification = notWired('plan-reverification');
// The function key is shortened because Forge allows 23 characters (forge lint).
export const actCreateReverifyTasks = notWired('create-reverification-tasks');
