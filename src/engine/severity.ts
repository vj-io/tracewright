// Status: generated, not run
// Engine spec sections 2.1 and 2.3: own and effective severity.
import type { Settings } from '../shared/types';
import type { Artifact, Link, Severity } from './types';

const DEFAULT_SEVERITY_LABELS: Settings['severityLabels'] = { '1': 'tw-sev-1', '2': 'tw-sev-2', '3': 'tw-sev-3' };

/** Hazard severity from the severity labels: the highest wins, none means 1. */
export function ownSeverity(labels: string[], severityLabels = DEFAULT_SEVERITY_LABELS): Severity {
  const set = new Set(labels.map((l) => l.toLowerCase()));
  const found = ([3, 2, 1] as const).find((s) => set.has(severityLabels[String(s) as '1' | '2' | '3'].toLowerCase()));
  return found ?? 1;
}

/** Highest hazard severity reachable along dependent → depended-on links, per artifact id (spec 2.3). */
export function effectiveSeverity(artifacts: Artifact[], links: Link[]): Map<string, Severity> {
  const eff = new Map<string, Severity>();
  for (const a of artifacts) eff.set(a.id, a.kind === 'hazard' ? (a.severity ?? 1) : 1);
  // Fixed point: values only rise and are capped at 3, so this ends after a few passes.
  let changed = true;
  while (changed) {
    changed = false;
    for (const l of links) {
      const from = eff.get(l.from) ?? 1;
      const to = eff.get(l.to) ?? 1;
      if (to > from) {
        eff.set(l.from, to);
        changed = true;
      }
    }
  }
  return eff;
}
