// Status: generated, not run
// Engine spec section 8: impact cone and score.
import { compareKeys } from './graph';
import type { Artifact, Link, LinkState, LinkType, Severity } from './types';

/** Breadth-first depth of each walk (spec 8, ER-18). */
export const CONE_MAX_DEPTH = 4;
/** Most nodes kept in a cone, origin not counted (spec 8, ER-18). */
export const CONE_MAX_NODES = 300;

const WEIGHT: Record<Severity, number> = { 1: 1, 2: 3, 3: 9 };
const RING_DECAY = 0.7;

export type ImpactNode = { id: string; ring: number; direction: 'up' | 'down' };
export type ImpactEdge = { linkId: string; from: string; to: string; type: LinkType; state: LinkState };
export type ImpactCone = { originId: string; nodes: ImpactNode[]; edges: ImpactEdge[]; score: number; truncated: boolean };

// Breadth-first distances from the origin along one direction, to CONE_MAX_DEPTH.
function walk(originId: string, next: Map<string, string[]>): Map<string, number> {
  const ring = new Map<string, number>();
  let frontier = [originId];
  for (let depth = 1; depth <= CONE_MAX_DEPTH && frontier.length; depth++) {
    const reached: string[] = [];
    for (const id of frontier) {
      for (const n of next.get(id) ?? []) {
        if (n === originId || ring.has(n)) continue;
        ring.set(n, depth);
        reached.push(n);
      }
    }
    frontier = reached;
  }
  return ring;
}

function push(map: Map<string, string[]>, key: string, value: string) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** Impact cone of a changed artifact: separate upstream and downstream walks, rings, score (spec 8). */
export function buildCone(
  originId: string,
  artifacts: Artifact[],
  links: Link[],
  states: Map<string, LinkState>,
  effSev: Map<string, Severity>,
): ImpactCone {
  const up = new Map<string, string[]>();
  const down = new Map<string, string[]>();
  for (const l of links) {
    push(up, l.from, l.to);
    push(down, l.to, l.from);
  }
  // Two walks, never mixed: going down then up would pull in unrelated branches (spec 8.3).
  const nodes = new Map<string, ImpactNode>();
  for (const [id, ring] of walk(originId, up)) nodes.set(id, { id, ring, direction: 'up' });
  for (const [id, ring] of walk(originId, down)) {
    const seen = nodes.get(id); // only on a cycle; keep the nearer ring, up on a tie
    if (!seen || ring < seen.ring) nodes.set(id, { id, ring, direction: 'down' });
  }

  const keyOf = new Map(artifacts.map((a) => [a.id, a.key]));
  const key = (id: string) => keyOf.get(id) ?? id;
  const sev = (id: string) => effSev.get(id) ?? 1;
  const contribution = (n: ImpactNode) => WEIGHT[sev(n.id)] * RING_DECAY ** (n.ring - 1);
  const byKey = (a: string, b: string) => compareKeys(key(a), key(b)) || compareKeys(a, b);

  const reached = [...nodes.values()];
  // The score counts every node reached, so the display cap never lowers the impact.
  const score = Math.round(reached.reduce((sum, n) => sum + contribution(n), 0) * 10) / 10;
  const truncated = reached.length > CONE_MAX_NODES;
  const kept = truncated
    ? reached
        .sort((a, b) => contribution(b) - contribution(a) || a.ring - b.ring || byKey(a.id, b.id))
        .slice(0, CONE_MAX_NODES)
    : reached;
  kept.sort(
    (a, b) =>
      a.ring - b.ring || (a.direction === b.direction ? 0 : a.direction === 'up' ? -1 : 1) || sev(b.id) - sev(a.id) || byKey(a.id, b.id),
  );

  const direction = new Map(kept.map((n) => [n.id, n.direction]));
  const inCone = (id: string) => id === originId || direction.has(id);
  // A link belongs to the cone when both ends are in it and it does not join an up node to a down node.
  const edges: ImpactEdge[] = links
    .filter((l) => inCone(l.from) && inCone(l.to))
    .filter((l) => !(direction.has(l.from) && direction.has(l.to) && direction.get(l.from) !== direction.get(l.to)))
    .sort((a, b) => byKey(a.from, b.from) || byKey(a.to, b.to) || compareKeys(a.id, b.id))
    .map((l) => ({ linkId: l.id, from: l.from, to: l.to, type: l.type, state: states.get(l.id) ?? 'unproven' }));

  return { originId, nodes: kept, edges, score, truncated };
}
