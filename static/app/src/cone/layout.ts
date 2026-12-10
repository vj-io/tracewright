// Status: generated, not run
// Lays the impact cone out as a line diagram, not a force-directed graph: four kind columns,
// round stations in rows, and connectors that run straight or turn at 45 degrees in the
// gutters between columns. Pure: same cone and width in, same drawing out.
import type { ArtifactRef, Cone, ConeEdge, Kind } from '@shared/types';

export const COLUMNS: { kind: Kind; title: string }[] = [
  { kind: 'hazard', title: 'Hazards' },
  { kind: 'control', title: 'Risk controls' },
  { kind: 'requirement', title: 'Requirements' },
  { kind: 'test', title: 'Tests' },
];
const COL_OF: Record<Kind, number> = { hazard: 0, control: 1, requirement: 2, test: 3 };

export const GEOMETRY = {
  pad: 8,
  firstRowY: 52,
  rowH: 66,
  r: 8,
  laneGap: 6,
  maxLanes: 7,
  minWidth: 520,
  // ponytail: per-column row cap keeps a 300-node cone readable in a panel;
  // the list view always carries every node.
  maxRowsPerColumn: 8,
};

export type Station = {
  /** Index in cone.nodes, or -1 for an origin that the nodes array does not list. */
  id: number;
  ref: ArtifactRef;
  ring: number;
  origin: boolean;
  col: number;
  row: number;
  x: number;
  y: number;
};
export type Route = { edge: ConeEdge; a: Station; b: Station; d: string; mid: { x: number; y: number }; exposed: boolean };
export type Overflow = { col: number; x: number; y: number; count: number };
export type ConeLayout = {
  width: number;
  height: number;
  colWidth: number;
  stations: Station[];
  routes: Route[];
  overflow: Overflow[];
};

type Entry = { id: number; ref: ArtifactRef; ring: number; direction: 'up' | 'down'; origin: boolean };

const naturalKey = (r: ArtifactRef) => (r.redacted ? '￿' : r.issueKey);
const severity = (r: ArtifactRef) => (r.redacted ? 0 : r.effSeverity);
const byImportance = (a: Entry, b: Entry) =>
  Number(b.origin) - Number(a.origin) ||
  a.ring - b.ring ||
  severity(b.ref) - severity(a.ref) ||
  naturalKey(a.ref).localeCompare(naturalKey(b.ref), 'en', { numeric: true });

/** The origin may be listed in `nodes` (ring 0 or same key) or not; edges may then point at -1. */
function normalise(cone: Cone): { entries: Entry[]; endpoint: (i: number) => number } {
  const key = cone.origin.redacted ? null : cone.origin.issueKey;
  let originId = cone.nodes.findIndex(
    (n) => n.ring === 0 || (key !== null && !n.ref.redacted && n.ref.issueKey === key),
  );
  const entries: Entry[] = cone.nodes.map((n, i) => ({
    id: i,
    ref: n.ref,
    ring: i === originId ? 0 : n.ring,
    direction: n.direction,
    origin: i === originId,
  }));
  if (originId < 0) {
    originId = -1;
    entries.push({ id: -1, ref: cone.origin, ring: 0, direction: 'up', origin: true });
  }
  return { entries, endpoint: (i) => (i >= 0 && i < cone.nodes.length ? i : originId) };
}

function columnOf(e: Entry, originCol: number): number {
  if (!e.ref.redacted) return COL_OF[e.ref.kind];
  // A hidden item has no kind: place it by direction and distance from the origin.
  const step = (e.direction === 'up' ? -1 : 1) * Math.max(1, e.ring);
  return Math.min(3, Math.max(0, originCol + step));
}

export function layoutCone(cone: Cone, availableWidth: number): ConeLayout {
  const g = GEOMETRY;
  const width = Math.max(g.minWidth, Math.floor(availableWidth) || 640);
  const colWidth = (width - 2 * g.pad) / 4;
  const colX = (c: number) => g.pad + colWidth * c + colWidth / 2;
  const boundaryX = (c: number) => g.pad + colWidth * c;
  const { entries, endpoint } = normalise(cone);
  const originCol = cone.origin.redacted ? 2 : COL_OF[cone.origin.kind];

  // 1. Columns, each capped; the rest is counted in an overflow marker.
  const columns: Entry[][] = [[], [], [], []];
  for (const e of entries) columns[columnOf(e, originCol)].push(e);
  const hiddenByCap: number[] = [0, 0, 0, 0];
  columns.forEach((list, c) => {
    list.sort(byImportance);
    if (list.length > g.maxRowsPerColumn) {
      hiddenByCap[c] = list.length - (g.maxRowsPerColumn - 1);
      list.length = g.maxRowsPerColumn - 1;
    }
  });
  const kept = new Map<number, { e: Entry; col: number }>();
  columns.forEach((list, col) => list.forEach((e) => kept.set(e.id, { e, col })));

  const edges = cone.edges
    .map((edge) => ({ edge, from: endpoint(edge.fromIndex), to: endpoint(edge.toIndex) }))
    .filter((x) => x.from !== x.to && kept.has(x.from) && kept.has(x.to));
  const neighbours = new Map<number, number[]>();
  for (const { from, to } of edges) {
    neighbours.set(from, [...(neighbours.get(from) ?? []), to]);
    neighbours.set(to, [...(neighbours.get(to) ?? []), from]);
  }

  // 2. Rows: the origin column first, then outward; each node sits near the mean row of
  //    its already placed neighbours, which keeps most connectors short and straight.
  const rowOf = new Map<number, number>();
  const order = [0, 1, 2, 3].sort((a, b) => Math.abs(a - originCol) - Math.abs(b - originCol) || a - b);
  for (const c of order) {
    const desired = (e: Entry) => {
      const placed = (neighbours.get(e.id) ?? []).filter((n) => rowOf.has(n)).map((n) => rowOf.get(n)!);
      return c === originCol || placed.length === 0
        ? Number.POSITIVE_INFINITY
        : placed.reduce((s, r) => s + r, 0) / placed.length;
    };
    const list = columns[c].map((e, i) => ({ e, i, want: desired(e) }));
    list.sort((a, b) => a.want - b.want || a.i - b.i);
    let prev = -1;
    for (const { e, want } of list) {
      // Ties round up the page (toward the origin's row) so the main chain stays one straight line.
      prev = Number.isFinite(want) ? Math.max(Math.ceil(want - 0.5), prev + 1) : prev + 1;
      rowOf.set(e.id, prev);
    }
  }

  const stations = new Map<number, Station>();
  for (const [id, { e, col }] of kept) {
    const row = rowOf.get(id)!;
    stations.set(id, { id, ref: e.ref, ring: e.ring, origin: e.origin, col, row, x: colX(col), y: g.firstRowY + row * g.rowH });
  }
  const overflow: Overflow[] = [];
  hiddenByCap.forEach((count, col) => {
    if (!count) return;
    const last = Math.max(-1, ...columns[col].map((e) => rowOf.get(e.id)!));
    overflow.push({ col, x: colX(col), y: g.firstRowY + (last + 1) * g.rowH, count });
  });

  // 3. Ports: edges meeting a station on one side fan out a few pixels, like parallel lines.
  type Side = 'L' | 'R';
  const sides = new Map<string, { idx: number; otherY: number }[]>();
  const attach = (id: number, side: Side, idx: number, otherY: number) => {
    const k = `${id}${side}`;
    sides.set(k, [...(sides.get(k) ?? []), { idx, otherY }]);
  };
  const ends = edges.map(({ from, to }, idx) => {
    const [a, b] = [stations.get(from)!, stations.get(to)!].sort((p, q) => p.col - q.col || p.y - q.y);
    const same = a.col === b.col;
    const sa: Side = same ? 'L' : 'R';
    attach(a.id, sa, idx, b.y);
    attach(b.id, 'L', idx, a.y);
    return { a, b, sa };
  });
  const offset = (id: number, side: Side, idx: number) => {
    const list = (sides.get(`${id}${side}`) ?? []).sort((p, q) => p.otherY - q.otherY || p.idx - q.idx);
    const n = list.length;
    const step = n > 1 ? Math.min(4, 10 / (n - 1)) : 0;
    return (list.findIndex((p) => p.idx === idx) - (n - 1) / 2) * step;
  };

  // 4. Lanes: vertical runs in one gutter get their own x so they never lie on top of each other.
  const geo = ends.map(({ a, b, sa }, idx) => {
    const y1 = a.y + offset(a.id, sa, idx);
    const y2 = b.y + offset(b.id, 'L', idx);
    const gutter = b.col; // boundary on the left of the right-hand (or shared) column
    return { a, b, y1, y2, gutter, needsLane: a.col === b.col || Math.abs(y2 - y1) >= 12 };
  });
  const lanes = new Map<number, number>();
  const laneCount = new Map<number, number>();
  for (let gi = 0; gi <= 3; gi++) {
    const inGutter = geo
      .map((x, idx) => ({ ...x, idx, lo: Math.min(x.a.row, x.b.row), hi: Math.max(x.a.row, x.b.row) }))
      .filter((x) => x.needsLane && x.gutter === gi)
      .sort((p, q) => p.lo - q.lo || p.hi - q.hi);
    const laneEnds: number[] = [];
    for (const x of inGutter) {
      let lane = laneEnds.findIndex((end) => end < x.lo);
      if (lane < 0) lane = laneEnds.push(x.hi) - 1;
      else laneEnds[lane] = x.hi;
      lanes.set(x.idx, lane % g.maxLanes);
    }
    laneCount.set(gi, Math.min(g.maxLanes, laneEnds.length));
  }

  const routes: Route[] = edges.map(({ edge }, idx) => {
    const { a, b, y1, y2, gutter, needsLane } = geo[idx];
    const bx = boundaryX(gutter);
    let d: string;
    let mid: { x: number; y: number };
    if (needsLane) {
      const n = laneCount.get(gutter) ?? 1;
      const lx = Math.max(2, bx + (lanes.get(idx)! - (n - 1) / 2) * g.laneGap);
      d = lanePath(a.x, y1, lx, b.x, y2);
      mid = { x: lx, y: (y1 + y2) / 2 };
    } else {
      d = jogPath(a.x, y1, bx, b.x, y2);
      mid = { x: bx, y: (y1 + y2) / 2 };
    }
    const exposed = (edge.state === 'proven' || edge.state === 'unproven') && Math.max(a.ring, b.ring) >= 2;
    return { edge, a, b, d, mid, exposed };
  });

  const lastY = Math.max(g.firstRowY, ...[...stations.values()].map((s) => s.y), ...overflow.map((o) => o.y));
  return { width, height: lastY + 52, colWidth, stations: [...stations.values()], routes, overflow };
}

/** Horizontal, 45 degrees into a vertical lane, vertical, 45 degrees out, horizontal. */
function lanePath(x1: number, y1: number, lx: number, x2: number, y2: number): string {
  const sy = Math.sign(y2 - y1) || 1;
  const s1 = Math.sign(lx - x1) || 1;
  const s2 = Math.sign(x2 - lx) || 1;
  const c = Math.min(6, Math.abs(y2 - y1) / 2, Math.abs(lx - x1), Math.abs(x2 - lx));
  return `M${r(x1)},${r(y1)} H${r(lx - s1 * c)} L${r(lx)},${r(y1 + sy * c)} V${r(y2 - sy * c)} L${r(lx + s2 * c)},${r(y2)} H${r(x2)}`;
}

/** Nearly level connectors: one short 45-degree jog centred on the gutter. */
function jogPath(x1: number, y1: number, gx: number, x2: number, y2: number): string {
  const h = Math.abs(y2 - y1) / 2;
  if (h === 0) return `M${r(x1)},${r(y1)} H${r(x2)}`;
  return `M${r(x1)},${r(y1)} H${r(gx - h)} L${r(gx + h)},${r(y2)} H${r(x2)}`;
}

const r = (n: number) => Math.round(n * 10) / 10;
