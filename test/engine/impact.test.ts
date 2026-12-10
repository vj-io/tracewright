// Status: run locally
// Engine spec section 8: impact cone and score.
import { describe, expect, it } from 'vitest';
import { buildCone, CONE_MAX_DEPTH, CONE_MAX_NODES } from '../../src/engine/impact';
import { effectiveSeverity } from '../../src/engine/severity';
import type { Artifact, Kind, Link, LinkState } from '../../src/engine/types';
import { loadSeed, r1Change, refOf, seedEvidence, statesOf } from './seed';

function r1Cone() {
  const s = loadSeed();
  const states = statesOf(s, seedEvidence(s), [r1Change(s)]);
  const cone = buildCone(s.id.R1, s.artifacts, s.links, states, effectiveSeverity(s.artifacts, s.links));
  return { s, cone, ref: refOf(s) };
}

describe('the R1 cone (spec 8 reference)', () => {
  it('does not depend on the order links arrive in', () => {
    const { s, cone } = r1Cone();
    const states = statesOf(s, seedEvidence(s), [r1Change(s)]);
    const reversed = buildCone(s.id.R1, s.artifacts, [...s.links].reverse(), states, effectiveSeverity(s.artifacts, s.links));
    expect(reversed).toEqual(cone);
  });

  it('is C1, R2, R3, T1, T2, T8 at ring 1 and H1, T3, T4 at ring 2', () => {
    const { s, cone, ref } = r1Cone();
    expect(cone.originId).toBe(s.id.R1);
    expect(cone.nodes.map((n) => `${ref[n.id]} ${n.ring} ${n.direction}`)).toEqual([
      'C1 1 up', 'R2 1 down', 'R3 1 down', 'T1 1 down', 'T2 1 down', 'T8 1 down',
      'H1 2 up', 'T3 2 down', 'T4 2 down',
    ]);
    expect(cone.truncated).toBe(false);
  });

  it('scores 6 × 9 + 3 × 9 × 0.7 = 72.9', () => {
    expect(r1Cone().cone.score).toBe(72.9);
  });

  it('does not mix the walks: C4 is not in the cone although R3 implements it', () => {
    const { s, cone, ref } = r1Cone();
    expect(cone.nodes.map((n) => n.id)).not.toContain(s.id.C4);
    const shown = cone.edges.map((e) => `${ref[e.from]}→${ref[e.to]}`);
    expect(shown).not.toContain('R3→C4');
    expect(shown).not.toContain('R2→C1'); // joins a down node to an up node: neither walk follows it
  });

  it('carries the links each walk followed, with their states, ordered by key; ring-1 links are the suspect ones', () => {
    const { cone, ref } = r1Cone();
    expect(cone.edges.map((e) => `${ref[e.from]}→${ref[e.to]} ${e.type} ${e.state}`)).toEqual([
      'C1→H1 mitigates proven',
      'R1→C1 implements suspect',
      'R2→R1 derives suspect',
      'R3→R1 derives suspect',
      'T1→R1 verifies suspect',
      'T2→R1 verifies suspect',
      'T3→R2 verifies proven',
      'T4→R3 verifies proven',
      'T8→R1 verifies suspect',
      'T8→R3 verifies proven',
    ]);
  });
});

// Small graphs for the bounds.
const art = (id: string, kind: Kind, severity?: 1 | 2 | 3): Artifact => ({
  id, key: `K-${id}`, kind, projectId: 'P', revision: 1, severity,
});
let nextLink = 0;
const link = (from: string, to: string, type: Link['type']): Link => ({ id: `L${++nextLink}`, from, to, type });
const allProven = (links: Link[]) => new Map<string, LinkState>(links.map((l) => [l.id, 'proven']));

describe('bounds (spec 8 and 12)', () => {
  it(`walks at most ${CONE_MAX_DEPTH} links in each direction`, () => {
    // R0 ← R1 ← … ← R10 (each derives from the one before); origin R5 in the middle.
    const ids = Array.from({ length: 11 }, (_, i) => `R${i}`);
    const artifacts = ids.map((id) => art(id, 'requirement'));
    const links = ids.slice(1).map((id, i) => link(id, ids[i], 'derives'));
    const cone = buildCone('R5', artifacts, links, allProven(links), effectiveSeverity(artifacts, links));
    expect(cone.nodes.map((n) => `${n.id}:${n.ring}${n.direction[0]}`).sort()).toEqual(
      ['R1:4u', 'R2:3u', 'R3:2u', 'R4:1u', 'R6:1d', 'R7:2d', 'R8:3d', 'R9:4d'].sort(),
    );
    expect(CONE_MAX_DEPTH).toBe(4);
  });

  it(`caps the cone at ${CONE_MAX_NODES} nodes, keeping the highest contributions, and sets truncated`, () => {
    // Origin O reaches no hazard itself. 299 parents A (up, ring 1, severity 1, contribution 1 each);
    // one derived requirement D (down, ring 1) that implements a control of a severity 3 hazard,
    // and its test TD (down, ring 2, contribution 9 × 0.7 = 6.3). 301 nodes: one A must go, TD stays.
    const parents = Array.from({ length: 299 }, (_, i) => art(`A${i + 1}`, 'requirement'));
    const artifacts = [
      art('O', 'requirement'), ...parents, art('D', 'requirement'), art('TD', 'test'), art('C', 'control'), art('H', 'hazard', 3),
    ];
    const links = [
      ...parents.map((p) => link('O', p.id, 'derives')),
      link('D', 'O', 'derives'), link('TD', 'D', 'verifies'), link('D', 'C', 'implements'), link('C', 'H', 'mitigates'),
    ];
    const cone = buildCone('O', artifacts, links, allProven(links), effectiveSeverity(artifacts, links));
    expect(cone.truncated).toBe(true);
    expect(cone.nodes).toHaveLength(300);
    const ids = cone.nodes.map((n) => n.id);
    expect(ids).toContain('TD');
    expect(ids).toContain('D');
    expect(ids).not.toContain('A299'); // lowest contribution, last by key among equals
    expect(ids).not.toContain('C'); // up from a down node: not in the cone
    expect(cone.edges.every((e) => e.from !== 'A299' && e.to !== 'A299')).toBe(true);
    // Output order: ring, then severity (D before the A parents despite its later key), then key.
    expect(ids.slice(0, 3)).toEqual(['D', 'A1', 'A2']);
    expect(ids.at(-1)).toBe('TD');
    // The score counts every node reached, so truncation never lowers it: 299 × 1 + 9 + 6.3.
    expect(cone.score).toBe(314.3);
    expect(CONE_MAX_NODES).toBe(300);
  });

  it('on a cycle, leaves the origin out and keeps a node once, at its nearer ring', () => {
    const artifacts = [art('A', 'requirement'), art('B', 'requirement'), art('C', 'requirement')];
    const links = [link('A', 'B', 'derives'), link('B', 'A', 'derives'), link('C', 'B', 'derives')];
    const cone = buildCone('A', artifacts, links, allProven(links), effectiveSeverity(artifacts, links));
    // B is 1 up (A→B) and 1 down (B→A): kept once, as up. C is 2 down (C→B→A) and not up from A.
    expect(cone.nodes).toEqual([
      { id: 'B', ring: 1, direction: 'up' },
      { id: 'C', ring: 2, direction: 'down' },
    ]);
  });

  it('is empty with a score of 0 for an item with no links', () => {
    const cone = buildCone('A', [art('A', 'requirement')], [], new Map(), new Map());
    expect(cone).toEqual({ originId: 'A', nodes: [], edges: [], score: 0, truncated: false });
  });
});
