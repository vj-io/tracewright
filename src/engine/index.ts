// Status: run locally
// Public API of the Tracewright engine: pure functions over plain data (engine spec).
export type { Artifact, Change, ChangeRisk, Covers, Evidence, Link } from './types';
export { adfToText, buildContent, contentHash, normalizeText } from './normalize';
export { classify, MAX_DIFF_CELLS, MAX_DIFF_CHARS, tokenize } from './classify';
export { compareKeys, inferLink, kindOf, type KindSettings } from './graph';
export { effectiveSeverity, ownSeverity } from './severity';
export {
  checkIndependence,
  escalate,
  latestChangesOnLink,
  openChangesOnLink,
  latestSemanticChange,
  linkState,
  revisionAt,
  stampCovers,
  stampLink,
  type IndependenceResult,
  type LinkStateResult,
} from './proof';
export { buildCone, CONE_MAX_DEPTH, CONE_MAX_NODES, type ImpactCone, type ImpactEdge, type ImpactNode } from './impact';
export { computeReadiness, type Blocker, type Gap, type ReadinessResult } from './readiness';
export { buildPlan, MAX_TASKS_PER_CALL, selectTasks, type OwnerSource, type PlanEntry, type PlanInput } from './plan';
export { renderImpactRecord, type ImpactRecordInput } from './record';
export { changeRisk, hitText } from './risk';
