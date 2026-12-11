// Status: generated, not run
// Shared contract between the Forge backend (resolvers, actions) and the Custom UI.
// Transcribed from the API specification, section 1. Change it here, in one place.

export type Kind = 'requirement' | 'hazard' | 'control' | 'test';
export type LinkType = 'verifies' | 'implements' | 'mitigates' | 'derives';
export type LinkState = 'proven' | 'suspect' | 'failed' | 'unproven';
export type Classification = 'editorial' | 'semantic';
export type TwgStatus = 'ok' | 'empty' | 'unavailable' | 'skipped';
export type Severity = 1 | 2 | 3;
export type ErrorCode =
  | 'NOT_TRACE_ITEM'
  | 'SETUP_PENDING'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'INDEPENDENCE_VIOLATION'
  | 'VALIDATION'
  | 'LINKING_DISABLED'
  | 'RATE_LIMITED'
  | 'GRAPH_UNAVAILABLE'
  | 'INTERNAL';

export type Envelope<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: ErrorCode; message: string } };

export type ArtifactRef =
  | {
      redacted: false;
      issueKey: string;
      kind: Kind;
      title: string;
      revision: number;
      effSeverity: Severity;
      url: string;
    }
  | { redacted: true };

export type LinkView = {
  linkId: string;
  type: LinkType;
  from: ArtifactRef;
  to: ArtifactRef;
  state: LinkState;
  provenBy?: {
    evidenceId: string;
    kind: 'run' | 'attestation' | 'baseline';
    /** Where the evidence came from: a real bench or CI run, a run simulated from the Setup page, or the demo seed. */
    source?: 'bench' | 'simulated' | 'manual' | 'seed';
    at: string;
    by?: string;
    summary: string;
  };
  /** The change the evidence predates; `issueKey` and `revision` name the text that needs proof (no key when that item is hidden). */
  suspectSince?: { changeId: string; at: string; issueKey?: string; revision?: number };
  taskKey?: string;
  /** Who should act on this link next (plan owner rules); shown in the Blockers table. */
  owner?: { accountId: string; displayName: string };
};

export type RuleHit = { rule: string; before?: string; after?: string };

/**
 * Which semantic changes to check first, from the stored rule hits: 'high' when a number, unit, limit,
 * modal, negation, condition, direction word or protected term changed, the text was too large to compare,
 * or a person escalated the change; 'low' when only wording changed. Both still make links suspect.
 */
export type ChangeRisk = 'high' | 'low';

export type ChangeSummary = {
  changeId: string;
  issueKey: string;
  classification: Classification;
  /** Semantic changes only. */
  risk?: ChangeRisk;
  reasons: RuleHit[];
  fromRevision: number;
  toRevision: number;
  actor?: string;
  at: string;
  escalated?: { by: string; reason: string; at: string };
  impact?: { score: number; suspectLinks: number; coneNodes: number };
  /** Summary, newline, description: the normalised text before and after the edit. */
  text?: { before: string; after: string };
};

export type ConeNode = { ref: ArtifactRef; ring: number; direction: 'up' | 'down' };
export type ConeEdge = {
  linkId: string;
  fromIndex: number;
  toIndex: number;
  type: LinkType;
  state: LinkState;
};
/** nodes[0] is the origin (ring 0); edges index into nodes. */
export type Cone = {
  changeId: string;
  origin: ArtifactRef;
  nodes: ConeNode[];
  edges: ConeEdge[];
  score: number;
  truncated: boolean;
  /** Node count before the 300-node cap; equals nodes.length when not truncated. */
  totalNodes?: number;
  hiddenCount: number;
  computedAt: string;
};

export type GapRule = 'NO_TEST' | 'NO_CONTROL';

export type Readiness = {
  projectKey: string;
  fixVersion?: string;
  percent: number | null;
  gate: 'ready' | 'not-ready';
  counts: { units: number; proven: number; suspect: number; failed: number; unproven: number };
  /** The suspect links split by the risk of the change behind each; a link with no known change counts as high. */
  suspectRisk?: { high: number; low: number };
  blockers: LinkView[];
  gaps: { rule: GapRule; item: ArtifactRef }[];
  hiddenCount: number;
  /** Runs of the project's tests that recompute has not processed yet; the figures move as they finish. */
  processingRuns?: number;
  computedAt: string;
};

export type PlanItem = {
  key: string; // linkId:changeId
  type: 'rerun' | 'reconfirm';
  link: LinkView;
  reason: string;
  effSeverity: Severity;
  /** The risk of the change that made the link suspect; absent for failed or unproven links. */
  risk?: ChangeRisk;
  suggestedOwner?: {
    accountId: string;
    displayName: string;
    source: 'teamwork-graph' | 'item-owner' | 'project-lead';
  };
  note?: string;
  taskKey?: string;
};

export type TeamContext = {
  status: TwgStatus;
  teams: { id: string; name: string }[];
  members: { accountId: string; displayName: string }[];
  fetchedAt: string;
  reason?: string;
};

export type PanelView = {
  item: ArtifactRef;
  links: LinkView[];
  proven: number;
  total: number;
  latestChange?: ChangeSummary;
  cone?: Cone;
  pending: boolean;
  computedAt: string;
};

export type Settings = {
  kindLabels: Record<Kind, string>;
  kindIssueTypes: Record<Kind, string[]>;
  severityLabels: Record<'1' | '2' | '3', string>;
  independenceRule: boolean;
  postImpactRecord: boolean;
  graphPublishProjects: string[];
  protectedTerms: Record<string, string[]>;
};

export type SetupView = {
  schemaVersion: number | null;
  seed?: { projectKey: string; issueCount: number; keyMap: Record<string, string>; createdAt: string; runsProcessing?: number };
  seedJob?: { state: 'running' | 'done' | 'failed'; done: number; total: number; error?: string };
  settings: Settings;
  bench: { url: string; tokenSet: boolean };
  graph: {
    read: TeamContext | null;
    connection: { connected: boolean; connectedAt?: string };
    published: { accepted: number; rejected: number; pending: number; skipped: number; lastSyncAt?: string };
  };
  health: { lastRecomputeAt?: string; appVersion: string };
};

export type AuditEntry = {
  auditId: string;
  at: string;
  actor?: string;
  action: string;
  targetType: string;
  targetId: string;
  detail: Record<string, unknown>;
};

/** Resolver name -> [payload, result]. The single source for `invoke` typing on both sides. */
export type ResolverMap = {
  getPanel: [{ issueKey: string }, PanelView];
  getCone: [{ changeId: string }, Cone];
  listChanges: [{ projectKey: string; fixVersion?: string; limit?: number }, ChangeSummary[]];
  escalateChange: [{ changeId: string; reason: string }, ChangeSummary];
  attestLink: [{ linkId: string; note: string }, LinkView];
  getReadiness: [{ projectKey: string; fixVersion?: string }, Readiness];
  getPlan: [{ projectKey: string; fixVersion?: string; changeId?: string }, PlanItem[]];
  createTasks: [
    { projectKey: string; fixVersion?: string; changeId?: string },
    { created: { key: string; taskKey: string }[]; skipped: number },
  ];
  getTeamContext: [{ projectKey: string }, TeamContext];
  getSetup: [Record<string, never>, SetupView];
  seedDemo: [{ mode: 'new' | 'existing'; projectKey?: string }, { jobId: string }];
  reindexProject: [{ projectKey: string }, { jobId: string }];
  simulateBenchRun: [{ testKey: string; result: 'pass' | 'fail'; summary?: string; tested?: 'current' | 'written' }, { evidenceId: string }];
  rotateBenchToken: [Record<string, never>, { token: string; url: string }];
  saveSettings: [{ settings: Settings }, Settings];
  exportAudit: [{ projectKey: string; from?: string; to?: string }, { filename: string; csv: string }];
  // Added beside the spec for the Audit tab (UX spec S2). Registered in names.json.
  listAudit: [{ projectKey: string; action?: string; limit?: number }, AuditEntry[]];
  // Added for the project page header and version picker. Registered in names.json.
  listVersions: [{ projectKey: string }, { id: string; name: string }[]];
  // Added for the Setup page project pickers. Registered in names.json.
  listProjects: [Record<string, never>, { id: string; key: string; name: string }[]];
  // Added for the trace matrix CSV on the Readiness tab: every link in scope. Registered in names.json.
  listTraceLinks: [{ projectKey: string; fixVersion?: string }, LinkView[]];
};
export type ResolverName = keyof ResolverMap;
