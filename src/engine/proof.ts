// Status: generated, not run
// Engine spec sections 5, 6 and 7: revisions, evidence coverage, proof state, independence.
import type { Change, Covers, Link } from './types';

/** Revision of an artifact at a time: to_revision of the latest semantic change effective by then, else 1. */
export function revisionAt(_artifactId: string, _time: string, _changes: Change[]): number {
  throw new Error('not implemented');
}

/** Covers for a run: the test and every item it verifies, each at its revision at run time. */
export function stampCovers(_testId: string, _targetIds: string[], _runAt: string, _changes: Change[]): Covers {
  throw new Error('not implemented');
}

/** Covers for an attestation or baseline: both ends of the link at their current revisions. */
export function stampLink(_link: Link, _revisionOf: (artifactId: string) => number): Covers {
  throw new Error('not implemented');
}
