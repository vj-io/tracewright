// Status: run locally
// Plain data the engine works on. Ids are Jira ids (issue id, issue link id) or ids the
// caller generated; times are ISO 8601 UTC strings. The backend maps these to the API types.
import type { ChangeRisk, Classification, GapRule, Kind, LinkState, LinkType, RuleHit, Severity } from '../shared/types';

export type { ChangeRisk, Classification, GapRule, Kind, LinkState, LinkType, RuleHit, Severity };

/** A trace item: a Jira issue with a kind (a tw_artifact row). */
export type Artifact = {
  id: string;
  key: string;
  kind: Kind;
  projectId: string;
  /** Current revision. Starts at 1, +1 per semantic change or escalation. */
  revision: number;
  /** Own severity from the severity labels; read for hazards only. */
  severity?: Severity;
  fixVersions?: string[];
  deleted?: boolean;
  /** Assignee, else reporter (owner_account_id). */
  ownerId?: string;
};

/** A trace link, stored dependent → depended-on (a tw_link row without its cached state). */
export type Link = { id: string; from: string; to: string; type: LinkType };

/** A detected change (a tw_change row). Semantic when toRevision > fromRevision. */
export type Change = {
  id: string;
  artifactId: string;
  classification: Classification;
  fromRevision: number;
  toRevision: number;
  actorId?: string;
  createdAt: string;
  escalatedAt?: string;
  escalatedBy?: string;
  escalationReason?: string;
  /** The stored rule hits, for the risk rank; absent reads as high risk. */
  reasons?: RuleHit[];
};

/** Map of artifact id to the revision a piece of evidence applies to. */
export type Covers = Record<string, number>;

/** A run, attestation or baseline (a tw_evidence row). */
export type Evidence = {
  id: string;
  kind: 'run' | 'attestation' | 'baseline';
  /** Set for runs. */
  testId?: string;
  /** Set for attestations and baselines. */
  linkId?: string;
  result: 'pass' | 'fail';
  covers: Covers;
  runAt: string;
  recordedAt: string;
  actorId?: string;
};
