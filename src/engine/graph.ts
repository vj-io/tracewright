// Status: run locally
// Engine spec sections 2.1 and 2.2: kinds and link meaning.
import type { Settings } from '../shared/types';
import type { Kind, Link, LinkType } from './types';

export type KindSettings = Pick<Settings, 'kindLabels' | 'kindIssueTypes'>;

// The order decides when an issue carries two kind labels (spec 2.1).
const KIND_ORDER: Kind[] = ['requirement', 'hazard', 'control', 'test'];

const DEFAULT_KINDS: KindSettings = {
  kindLabels: { requirement: 'tw-requirement', hazard: 'tw-hazard', control: 'tw-control', test: 'tw-test' },
  kindIssueTypes: { requirement: ['Requirement'], hazard: ['Hazard'], control: ['Risk Control'], test: ['Test Case', 'Test'] },
};

const lower = (s: string) => s.toLowerCase();

/** Kind of an issue from its labels, else its issue type (spec 2.1); `conflict` when two kind labels. */
export function kindOf(
  issue: { labels: string[]; issueTypeName?: string | null },
  settings: KindSettings = DEFAULT_KINDS,
): { kind: Kind | null; conflict: boolean } {
  const labels = new Set(issue.labels.map(lower));
  const byLabel = KIND_ORDER.filter((k) => labels.has(lower(settings.kindLabels[k])));
  if (byLabel.length) return { kind: byLabel[0], conflict: byLabel.length > 1 };
  const type = lower(issue.issueTypeName ?? '');
  const byType = KIND_ORDER.find((k) => settings.kindIssueTypes[k].some((t) => lower(t) === type));
  return { kind: type && byType ? byType : null, conflict: false };
}

// Spec 2.2: unordered pair of kinds → link type and which kind depends on the other.
// requirement + requirement (derives) keeps the Jira direction and is handled apart.
const PAIRS: Record<string, { type: LinkType; dependent: Kind }> = {
  'requirement|test': { type: 'verifies', dependent: 'test' },
  'control|test': { type: 'verifies', dependent: 'test' },
  'control|requirement': { type: 'implements', dependent: 'requirement' },
  'control|hazard': { type: 'mitigates', dependent: 'control' },
  'hazard|requirement': { type: 'mitigates', dependent: 'requirement' },
};

/** Trace link from a Jira issue link, or null when the two kinds form no trace pair (spec 2.2). */
export function inferLink(
  jiraLink: { id: string; sourceIssueId: string; destinationIssueId: string },
  kindOfIssue: (issueId: string) => Kind | null,
): Link | null {
  const { id, sourceIssueId: source, destinationIssueId: destination } = jiraLink;
  if (source === destination) return null;
  const sourceKind = kindOfIssue(source);
  const destinationKind = kindOfIssue(destination);
  if (!sourceKind || !destinationKind) return null;
  if (sourceKind === 'requirement' && destinationKind === 'requirement') {
    return { id, from: source, to: destination, type: 'derives' };
  }
  const pair = PAIRS[[sourceKind, destinationKind].sort().join('|')];
  if (!pair || sourceKind === destinationKind) return null;
  return sourceKind === pair.dependent
    ? { id, from: source, to: destination, type: pair.type }
    : { id, from: destination, to: source, type: pair.type };
}

const CHUNK_RE = /\d+|\D+/g;

/** Compare issue keys with numbers in number order (VENT-9 before VENT-10); plain code-unit order otherwise. */
export function compareKeys(a: string, b: string): number {
  const x = a.match(CHUNK_RE) ?? [];
  const y = b.match(CHUNK_RE) ?? [];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] === y[i]) continue;
    const numeric = /^\d/.test(x[i]) && /^\d/.test(y[i]);
    if (numeric) {
      // Compare digit strings without converting, so long ids never lose precision.
      const p = x[i].replace(/^0+(?=\d)/, '');
      const q = y[i].replace(/^0+(?=\d)/, '');
      if (p.length !== q.length) return p.length - q.length;
      if (p !== q) return p < q ? -1 : 1;
      continue;
    }
    return x[i] < y[i] ? -1 : 1;
  }
  // Every chunk equal so far: the shorter key is a prefix of the longer one.
  return a < b ? -1 : a > b ? 1 : 0;
}
