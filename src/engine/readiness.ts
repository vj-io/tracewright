// Status: generated, not run
// Engine spec section 9: release readiness.
import { compareKeys } from './graph';
import type { Artifact, GapRule, Link, LinkState, Severity } from './types';

export type Gap = { rule: GapRule; artifactId: string };
export type Blocker =
  | { type: 'link'; linkId: string; state: Exclude<LinkState, 'proven'>; severity: Severity }
  | { type: 'gap'; rule: GapRule; artifactId: string; severity: Severity };
export type ReadinessResult = {
  counts: { units: number; proven: number; suspect: number; failed: number; unproven: number };
  percent: number | null;
  gate: 'ready' | 'not-ready';
  blockers: Blocker[];
  gaps: Gap[];
};

/** Readiness of a project, optionally one fix version: counts, percent, gate, blockers, gaps (spec 9). */
export function computeReadiness(
  scope: { projectId: string; fixVersion?: string },
  artifacts: Artifact[],
  links: Link[],
  states: Map<string, LinkState>,
  effSev: Map<string, Severity>,
): ReadinessResult {
  const live = artifacts.filter((a) => a.projectId === scope.projectId && !a.deleted);
  const inVersion = (a: Artifact) => scope.fixVersion === undefined || (a.fixVersions ?? []).includes(scope.fixVersion);
  const requirements = new Set(live.filter((a) => a.kind === 'requirement' && inVersion(a)).map((a) => a.id));
  const controls = new Set(links.filter((l) => l.type === 'implements' && requirements.has(l.from)).map((l) => l.to));
  const inScope = links.filter(
    (l) => requirements.has(l.from) || requirements.has(l.to) || (l.type === 'mitigates' && controls.has(l.from)),
  );

  const verified = new Set(links.filter((l) => l.type === 'verifies').map((l) => l.to));
  const mitigated = new Set(links.filter((l) => l.type === 'mitigates').map((l) => l.to));
  const gaps: Gap[] = [
    ...[...requirements].filter((id) => !verified.has(id)).map((artifactId) => ({ rule: 'NO_TEST' as const, artifactId })),
    ...live
      .filter((a) => a.kind === 'hazard' && !mitigated.has(a.id))
      .map((a) => ({ rule: 'NO_CONTROL' as const, artifactId: a.id })),
  ];

  const stateOf = (l: Link) => states.get(l.id) ?? 'unproven';
  const count = (s: LinkState) => inScope.filter((l) => stateOf(l) === s).length;
  const units = inScope.length + gaps.length;
  const counts = { units, proven: count('proven'), suspect: count('suspect'), failed: count('failed'), unproven: count('unproven') + gaps.length };
  // An empty scope is not "ready": there is nothing to show as proven.
  const gate = units > 0 && counts.proven === units ? 'ready' : 'not-ready';

  const keyOf = new Map(artifacts.map((a) => [a.id, a.key]));
  const key = (id: string) => keyOf.get(id) ?? id;
  const sev = (id: string) => effSev.get(id) ?? 1;
  // Sort keys: severity desc, then the (dependent) item key, then the depended-on key, then id.
  type Sortable = { item: Blocker; severity: Severity; keys: string[] };
  const sortable: Sortable[] = [
    ...inScope
      .filter((l) => stateOf(l) !== 'proven')
      .map((l) => {
        const severity = Math.max(sev(l.from), sev(l.to)) as Severity;
        const state = stateOf(l) as Exclude<LinkState, 'proven'>;
        return { item: { type: 'link' as const, linkId: l.id, state, severity }, severity, keys: [key(l.from), key(l.to), l.id] };
      }),
    ...gaps.map((g) => ({ item: { type: 'gap' as const, ...g, severity: sev(g.artifactId) }, severity: sev(g.artifactId), keys: [key(g.artifactId), '', g.rule] })),
  ];
  const byKeys = (a: string[], b: string[]) => a.reduce((d, k, i) => d || compareKeys(k, b[i]), 0);
  sortable.sort((a, b) => b.severity - a.severity || byKeys(a.keys, b.keys));
  const blockers = sortable.map((s) => s.item);

  return {
    counts,
    percent: units ? Math.floor((100 * counts.proven) / units) : null,
    gate,
    blockers,
    gaps: blockers.flatMap((b) => (b.type === 'gap' ? [{ rule: b.rule, artifactId: b.artifactId }] : [])),
  };
}
