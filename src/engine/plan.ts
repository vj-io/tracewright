// Status: run locally
// Engine spec section 10: re-verification plan.
import { compareKeys } from './graph';
import { latestChangesOnLink, openChangesOnLink } from './proof';
import { changeRisk } from './risk';
import type { Artifact, Change, ChangeRisk, Link, LinkState, Severity } from './types';

/** Most tasks created per call (spec 10, ER-18). */
export const MAX_TASKS_PER_CALL = 25;

export type OwnerSource = 'teamwork-graph' | 'item-owner' | 'project-lead';
export type PlanEntry = {
  /** Stable task key `linkId:changeId` (`linkId:none` when no semantic change explains the state). */
  key: string;
  type: 'rerun' | 'reconfirm';
  link: Link;
  state: LinkState;
  changeId?: string;
  severity: Severity;
  /** Risk of the change behind a suspect link; absent for failed and unproven links. */
  risk?: ChangeRisk;
  reason: string;
  owner?: { accountId: string; source: OwnerSource };
  note?: string;
};

export type PlanInput = {
  links: Link[];
  states: Map<string, LinkState>;
  artifacts: Artifact[];
  effSev: Map<string, Severity>;
  changes: Change[];
  /** Candidate reviewers in preference order (from Teamwork Graph when available). */
  reviewers: string[];
  projectLeadId?: string;
};

const REASONS: Record<'rerun' | 'reconfirm', Record<'failed' | 'unproven', string>> = {
  rerun: { failed: 'The latest run failed.', unproven: 'No run covers this link yet.' },
  reconfirm: { failed: 'The latest confirmation failed.', unproven: 'No confirmation recorded yet.' },
};
const NOTE_NO_OWNER = 'No assignee, reporter or project lead was found. Choose an owner by hand.';
const NOTE_NOT_INDEPENDENT = 'No candidate is independent of the change author. Choose a reviewer by hand.';

/** Ordered plan of reruns and reconfirmations for the non-proven links given (spec 10). */
export function buildPlan(input: PlanInput): PlanEntry[] {
  const byId = new Map(input.artifacts.map((a) => [a.id, a]));
  const key = (id: string) => byId.get(id)?.key ?? id;
  const sev = (id: string) => input.effSev.get(id) ?? 1;
  const lead = input.projectLeadId;

  const entries = input.links.flatMap((link): PlanEntry[] => {
    const state = input.states.get(link.id) ?? 'unproven';
    if (state === 'proven') return [];
    const type = link.type === 'verifies' ? 'rerun' : 'reconfirm';
    const latest = latestChangesOnLink(link, input.changes);
    const change = latest[0];
    // A re-run of a test nobody updated does not cover the item's new text (spec 6), so say what does.
    const howToRerun =
      type === 'rerun' && change && change.artifactId === link.to
        ? ` Update ${key(link.from)} for it and re-run it, or have the bench name revision ${change.toRevision}.`
        : '';
    const risk = state === 'suspect' && change ? changeRisk(change.classification, change.reasons ?? [], !!change.escalatedAt) : undefined;
    // Words only: a design link closes with a reviewer's note; a test link still needs a run.
    const wordsOnlyNext =
      type !== 'rerun'
        ? 'A reviewer can confirm the link with a note.'
        : change && change.artifactId === link.to
          ? `Re-run ${key(link.from)} after updating it, or with the bench naming revision ${change.toRevision}.`
          : `Re-run ${key(link.from)}.`;
    const reason =
      state === 'suspect'
        ? change
          ? risk === 'low'
            ? `Words changed only: ${key(change.artifactId)} changed to revision ${change.toRevision}. ${wordsOnlyNext}`
            : `${key(change.artifactId)} changed to revision ${change.toRevision}.${howToRerun}`
          : 'The evidence predates the current revisions.'
        : REASONS[type][state];
    const entry: PlanEntry = {
      key: `${link.id}:${change?.id ?? 'none'}`,
      type,
      link,
      state,
      severity: Math.max(sev(link.from), sev(link.to)) as Severity,
      reason,
    };
    if (change) entry.changeId = change.id;
    if (risk) entry.risk = risk;

    let owner: PlanEntry['owner'];
    if (type === 'rerun') {
      const testOwner = byId.get(link.from)?.ownerId; // assignee, else reporter
      if (testOwner) owner = { accountId: testOwner, source: 'item-owner' };
      else if (lead) owner = { accountId: lead, source: 'project-lead' };
    } else {
      // Every change the independence rule could look at (a superset without the covers), so the plan never proposes someone it would refuse.
      const authors = new Set(openChangesOnLink(link, input.changes).map((c) => c.actorId));
      const independent = (id: string | undefined): id is string => !!id && !authors.has(id);
      const reviewer = input.reviewers.find(independent);
      const itemOwner = byId.get(link.to)?.ownerId;
      if (reviewer) owner = { accountId: reviewer, source: 'teamwork-graph' };
      else if (independent(itemOwner)) owner = { accountId: itemOwner, source: 'item-owner' };
      else if (independent(lead)) owner = { accountId: lead, source: 'project-lead' };
    }
    if (owner) entry.owner = owner;
    else entry.note = type === 'rerun' ? NOTE_NO_OWNER : NOTE_NOT_INDEPENDENT;
    return [entry];
  });

  // Severity desc, a words-only change after the rest, rerun before reconfirm, then keys ascending.
  const low = (p: PlanEntry) => Number(p.risk === 'low');
  return entries.sort(
    (a, b) =>
      b.severity - a.severity ||
      low(a) - low(b) ||
      (a.type === b.type ? 0 : a.type === 'rerun' ? -1 : 1) ||
      compareKeys(key(a.link.from), key(b.link.from)) ||
      compareKeys(key(a.link.to), key(b.link.to)) ||
      compareKeys(a.key, b.key),
  );
}

/** Plan entries to turn into tasks now: keys not yet used, at most MAX_TASKS_PER_CALL; the rest are counted. */
export function selectTasks(
  plan: PlanEntry[],
  existingKeys: Set<string>,
): { create: PlanEntry[]; skipped: number; deferred: number } {
  const fresh = plan.filter((p) => !existingKeys.has(p.key));
  return {
    create: fresh.slice(0, MAX_TASKS_PER_CALL),
    skipped: plan.length - fresh.length,
    deferred: Math.max(0, fresh.length - MAX_TASKS_PER_CALL),
  };
}
