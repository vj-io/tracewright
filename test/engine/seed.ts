// Status: run locally
// Builds the VX-200 seed (test/fixtures/vx200.json) as engine data, the way the seeder and
// recompute will: issue ids 10001..10023 and keys VENT-1..VENT-23 in file order, Jira link ids
// 20001.., kinds from labels, link meaning inferred from kinds, a baseline per design link and
// the nine seed runs stamped at their run time.
import { inferLink, kindOf } from '../../src/engine/graph';
import { buildContent } from '../../src/engine/normalize';
import { ownSeverity } from '../../src/engine/severity';
import { linkState, revisionAt, stampCovers, stampLink } from '../../src/engine/proof';
import type { Artifact, Change, Evidence, Kind, Link, LinkState } from '../../src/engine/types';
import seed from '../fixtures/vx200.json';

export const PROJECT_ID = '10000';
export const VERSION = '2.4.0';
export const REGISTERED_AT = '2026-12-19T05:00:00Z';

/** One-paragraph ADF document, as Jira returns a description. */
export const adf = (text: string) => ({
  type: 'doc',
  version: 1,
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

export type Seed = {
  id: Record<string, string>; // seed ref (R1, T8 ...) → issue id
  artifacts: Artifact[];
  links: Link[];
  content: Record<string, string>; // issue id → content
  summary: Record<string, string>;
  description: Record<string, string>;
};

export function loadSeed(): Seed {
  const id: Record<string, string> = {};
  const artifacts: Artifact[] = seed.artifacts.map((a, i) => {
    id[a.ref] = String(10001 + i);
    const labels = [seed.kindLabels[a.kind as Kind]];
    if (a.severity) labels.push(`tw-sev-${a.severity}`);
    const kind = kindOf({ labels, issueTypeName: 'Task' }).kind;
    if (!kind) throw new Error(`seed item ${a.ref} has no kind`);
    return {
      id: id[a.ref],
      key: `VENT-${i + 1}`,
      kind,
      projectId: PROJECT_ID,
      revision: 1,
      severity: ownSeverity(labels),
      fixVersions: a.fixVersion ? [a.fixVersion] : [],
      ownerId: `owner-${a.ref}`,
    };
  });
  const kindById = new Map(artifacts.map((a) => [a.id, a.kind]));
  const links = seed.links.map((l, i) => {
    const link = inferLink(
      { id: String(20001 + i), sourceIssueId: id[l.dependent], destinationIssueId: id[l.dependedOn] },
      (issueId) => kindById.get(issueId) ?? null,
    );
    if (!link) throw new Error(`seed link ${l.dependent}→${l.dependedOn} is not a trace link`);
    return link;
  });
  const content: Record<string, string> = {};
  const summary: Record<string, string> = {};
  const description: Record<string, string> = {};
  seed.artifacts.forEach((a) => {
    summary[id[a.ref]] = a.summary;
    description[id[a.ref]] = a.description;
    content[id[a.ref]] = buildContent(a.summary, adf(a.description));
  });
  return { id, artifacts, links, content, summary, description };
}

/** The seed's evidence: one baseline per design link, then the nine seed runs stamped at run time. */
export function seedEvidence(s: Seed): Evidence[] {
  const revision = (issueId: string) => s.artifacts.find((a) => a.id === issueId)?.revision ?? 1;
  const baselines: Evidence[] = s.links
    .filter((l) => l.type !== 'verifies')
    .map((l) => ({
      id: `base-${l.id}`,
      kind: 'baseline',
      linkId: l.id,
      result: 'pass',
      covers: stampLink(l, revision),
      runAt: REGISTERED_AT,
      recordedAt: REGISTERED_AT,
    }));
  const runs: Evidence[] = seed.evidence.map((r) => {
    const testId = s.id[r.test];
    const targets = s.links.filter((l) => l.type === 'verifies' && l.from === testId).map((l) => l.to);
    return {
      id: `run-${r.externalRunId}`,
      kind: 'run',
      testId,
      result: r.result as 'pass' | 'fail',
      covers: stampCovers(testId, targets.map((id) => ({ id, linkedAt: r.runAt })), r.runAt, []),
      runAt: r.runAt,
      recordedAt: REGISTERED_AT,
    };
  });
  return [...baselines, ...runs];
}

/** Issue id → seed ref, for readable assertions. */
export const refOf = (s: Seed) => Object.fromEntries(Object.entries(s.id).map(([ref, id]) => [id, ref]));

/** Every link's state, with revisions taken from the changes, as recompute will compute them. */
export function statesOf(s: Seed, evidence: Evidence[], changes: Change[]): Map<string, LinkState> {
  const revisionOf = (id: string) => revisionAt(id, '9999-12-31T00:00:00Z', changes);
  return new Map(s.links.map((l) => [l.id, linkState(l, { revisionOf, evidence, changes }).state]));
}

/** The reference semantic change: Marco edits R1 from 20 s to 30 s (revision 1 → 2). */
export const r1Change = (s: Seed): Change => ({
  id: 'chg-r1',
  artifactId: s.id.R1,
  classification: 'semantic',
  fromRevision: 1,
  toRevision: 2,
  actorId: 'marco',
  createdAt: '2026-12-19T06:02:11Z',
});
