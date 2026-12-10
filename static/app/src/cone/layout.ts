// Status: run locally
// Lays the impact cone out as a line diagram, not a force-directed graph: four kind columns,
// round stations in rows with their labels below and to the right, and connectors that run
// straight or turn at 45 degrees. Edges that leave one station on the same side, into the
// same gutter and in the same state share one trunk, like branch lines on a transit map.
// Links inside one column run as a bracket left of the circles, clear of every label.
// Pure: same cone and width in, same drawing out.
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
  firstRowY: 58,
  rowH: 74,
  r: 8,
  /** Band inset from the column edge; the gutter between bands is twice this. */
  inset: 10,
  laneGap: 9,
  maxLanes: 7,
  minWidth: 520,
  minColWidth: 120,
  /** Below this container width the list view is the default. */
  listBelow: 560,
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
  /** Room for the key and title, which start at the circle's left edge. */
  labelWidth: number;
};
export type Route = {
  edge: ConeEdge;
  a: Station;
  b: Station;
  d: string;
  mid: { x: number; y: number };
  exposed: boolean;
  /** Routes with the same group share their first run and their vertical trunk. */
  group: string;
};
export type Overflow = { col: number; x: number; y: number; count: number };
export type Column = { left: number; width: number; stationX: number };
export type ConeLayout = {
  width: number;
  height: number;
  cols: Column[];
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

/** The origin is nodes[0] (ring 0) from the backend, but older payloads leave it out; edges may then point at -1. */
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

/** Widths follow the square root of each column's row count, never below the minimum. */
export function columnWidths(rows: number[], total: number, min: number): number[] {
  const weight = rows.map((n) => Math.sqrt(Math.max(1, n)));
  const fixed = new Set<number>();
  let widths = weight.map(() => total / weight.length);
  for (let pass = 0; pass < weight.length; pass++) {
    const free = total - fixed.size * min;
    const sum = weight.reduce((s, w, i) => (fixed.has(i) ? s : s + w), 0);
    widths = weight.map((w, i) => (fixed.has(i) ? min : (free * w) / sum));
    const under = widths.findIndex((w, i) => !fixed.has(i) && w < min);
    if (under < 0) break;
    fixed.add(under);
  }
  return widths;
}

type LaneItem = { key: string; lo: number; hi: number; leaves: number[]; arrives: number[] };

/** Greedy interval colouring (the lowest lane whose last run ends above this one), then the
 *  lanes are ordered left to right so that a line leaving the left column on row R sits left
 *  of any line arriving in the right column on row R; otherwise their level runs would overlap. */
function assignLanes(items: LaneItem[], maxLanes: number): { lane: Map<string, number>; count: number } {
  const colour = new Map<string, number>();
  const ends: number[] = [];
  for (const it of [...items].sort((p, q) => p.lo - q.lo || p.hi - q.hi)) {
    let i = ends.findIndex((end) => end < it.lo);
    if (i < 0) i = ends.push(it.hi) - 1;
    else ends[i] = it.hi;
    colour.set(it.key, i);
  }
  // Two items with such a constraint share row R, so they never share a lane: no self-loops.
  const after = ends.map(() => new Set<number>());
  for (const p of items)
    for (const q of items)
      if (p !== q && p.leaves.some((r) => q.arrives.includes(r))) after[colour.get(p.key)!].add(colour.get(q.key)!);
  const indeg = ends.map(() => 0);
  after.forEach((set) => set.forEach((j) => indeg[j]++));
  const order: number[] = [];
  const ready = ends.map((_, i) => i).filter((i) => indeg[i] === 0);
  while (order.length < ends.length) {
    // A cycle cannot be satisfied: take the lowest lane still waiting and carry on.
    if (!ready.length) ready.push(ends.findIndex((_, i) => !order.includes(i)));
    ready.sort((a, b) => a - b);
    const i = ready.shift()!;
    order.push(i);
    for (const j of after[i]) if (--indeg[j] === 0 && !order.includes(j)) ready.push(j);
  }
  const lane = new Map([...colour].map(([key, c]) => [key, order.indexOf(c) % maxLanes]));
  return { lane, count: Math.min(maxLanes, ends.length) };
}

export function layoutCone(cone: Cone, availableWidth: number): ConeLayout {
  const g = GEOMETRY;
  const width = Math.max(g.minWidth, Math.floor(availableWidth) || 640);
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
  const colOfId = (id: number) => kept.get(id)!.col;

  // 3. Each edge: its left (or, inside one column, upper) end `a`, and the group it bundles into.
  type Side = 'L' | 'R';
  const geo = edges.map(({ edge, from, to }) => {
    const [a, b] = [from, to].sort((p, q) => colOfId(p) - colOfId(q) || rowOf.get(p)! - rowOf.get(q)!);
    const same = colOfId(a) === colOfId(b);
    const sa: Side = same ? 'L' : 'R';
    const channel = same ? `S${colOfId(a)}` : `G${colOfId(b)}`;
    return { edge, a, b, same, sa, channel, group: `${a}|${sa}|${channel}|${edge.state}` };
  });
  const groups = new Map<string, typeof geo>();
  for (const x of geo) groups.set(x.group, [...(groups.get(x.group) ?? []), x]);

  // 4. Lanes. Brackets inside a column get lanes left of the circles; vertical runs between
  //    columns get lanes in the gutter. One lane per group, so a bundle draws one trunk.
  const item = (key: string, members: typeof geo, ends: boolean): LaneItem => {
    const rows = members.flatMap((m) => [rowOf.get(m.a)!, rowOf.get(m.b)!]);
    return {
      key,
      lo: Math.min(...rows),
      hi: Math.max(...rows),
      leaves: ends ? [rowOf.get(members[0].a)!] : [],
      arrives: ends ? members.map((m) => rowOf.get(m.b)!) : [],
    };
  };
  const bracketLanes = [0, 1, 2, 3].map((c) =>
    assignLanes(
      [...groups.entries()].filter(([, m]) => m[0].channel === `S${c}`).map(([key, m]) => item(key, m, false)),
      g.maxLanes,
    ),
  );
  const gutterLanes = [0, 1, 2, 3].map((c) =>
    assignLanes(
      [...groups.entries()]
        .filter(([, m]) => m[0].channel === `G${c}` && (m.length > 1 || rowOf.get(m[0].a) !== rowOf.get(m[0].b)))
        .map(([key, m]) => item(key, m, true)),
      g.maxLanes,
    ),
  );
  const laneOf = (lanes: (typeof gutterLanes)[number], key: string) => lanes.lane.get(key) ?? null;

  // 5. Columns: weighted widths; circles sit left in the band, after the bracket lanes.
  const rowsUsed = columns.map((list, c) => list.length + (hiddenByCap[c] ? 1 : 0));
  const widths = columnWidths(rowsUsed, width - 2 * g.pad, g.minColWidth);
  const cols: Column[] = [];
  widths.reduce((left, w, c) => {
    const bracketRoom = bracketLanes[c].count ? 10 + bracketLanes[c].count * g.laneGap : 0;
    cols.push({ left, width: w, stationX: left + g.inset + 8 + bracketRoom + g.r });
    return left + w;
  }, g.pad);

  const stations = new Map<number, Station>();
  for (const [id, { e, col }] of kept) {
    const row = rowOf.get(id)!;
    const x = cols[col].stationX;
    const labelWidth = cols[col].left + cols[col].width - g.inset - 6 - (x - g.r);
    stations.set(id, { id, ref: e.ref, ring: e.ring, origin: e.origin, col, row, x, y: g.firstRowY + row * g.rowH, labelWidth });
  }
  const overflow: Overflow[] = [];
  hiddenByCap.forEach((count, col) => {
    if (!count) return;
    const last = Math.max(-1, ...columns[col].map((e) => rowOf.get(e.id)!));
    overflow.push({ col, x: cols[col].stationX, y: g.firstRowY + (last + 1) * g.rowH, count });
  });

  // 6. Ports: lines meeting a station on one side fan out a few pixels, like parallel tracks.
  //    A group takes one port at its shared end; each member takes its own at the far end.
  const ports = new Map<string, { id: string; otherY: number }[]>();
  const attach = (station: number, side: Side, id: string, otherY: number) => {
    const k = `${station}${side}`;
    if (!(ports.get(k) ?? []).some((p) => p.id === id)) ports.set(k, [...(ports.get(k) ?? []), { id, otherY }]);
  };
  const yOf = (id: number) => stations.get(id)!.y;
  for (const [key, members] of groups) {
    const meanY = members.reduce((s, m) => s + yOf(m.b), 0) / members.length;
    attach(members[0].a, members[0].sa, key, meanY);
    for (const m of members) attach(m.b, 'L', m.edge.linkId, yOf(m.a));
  }
  const offset = (station: number, side: Side, id: string) => {
    const list = (ports.get(`${station}${side}`) ?? []).sort((p, q) => p.otherY - q.otherY || p.id.localeCompare(q.id));
    const n = list.length;
    const step = n > 1 ? Math.min(6, 14 / (n - 1)) : 0;
    return (list.findIndex((p) => p.id === id) - (n - 1) / 2) * step;
  };

  // 7. Paths.
  const routes: Route[] = [];
  for (const [key, members] of groups) {
    const first = members[0];
    const a = stations.get(first.a)!;
    const y1 = a.y + offset(a.id, first.sa, key);
    let lx: number | null = null;
    if (first.same) {
      const lane = laneOf(bracketLanes[a.col], key) ?? 0;
      lx = a.x - g.r - 10 - lane * g.laneGap;
    } else {
      const lanes = gutterLanes[stations.get(first.b)!.col];
      const lane = laneOf(lanes, key);
      if (lane !== null) lx = Math.max(2, cols[stations.get(first.b)!.col].left + (lane - (lanes.count - 1) / 2) * g.laneGap);
    }
    // One corner size for the whole group, so every member draws the same trunk.
    const corner =
      lx === null
        ? 0
        : Math.min(
            6,
            Math.abs(lx - a.x),
            ...members.map((m) => Math.abs(stations.get(m.b)!.x - lx!)),
            ...members.map((m) => Math.abs(yOf(m.b) - y1) / 2).filter((h) => h >= 2),
          );
    for (const m of members) {
      const b = stations.get(m.b)!;
      const y2 = b.y + offset(b.id, 'L', m.edge.linkId);
      let d: string;
      let mid: { x: number; y: number };
      if (lx === null) {
        const gx = cols[b.col].left;
        d = jogPath(a.x, y1, gx, b.x, y2);
        mid = { x: gx, y: (y1 + y2) / 2 };
      } else if (Math.abs(y2 - y1) < 2 * corner || Math.abs(y2 - y1) < 2) {
        d = jogPath(a.x, y1, lx, b.x, y2);
        mid = { x: lx, y: (y1 + y2) / 2 };
      } else {
        d = lanePath(a.x, y1, lx, b.x, y2, corner);
        mid = { x: lx, y: (y1 + y2) / 2 };
      }
      const exposed = (m.edge.state === 'proven' || m.edge.state === 'unproven') && Math.max(a.ring, b.ring) >= 2;
      routes.push({ edge: m.edge, a, b, d, mid, exposed, group: key });
    }
  }

  const lastY = Math.max(g.firstRowY, ...[...stations.values()].map((s) => s.y), ...overflow.map((o) => o.y));
  return { width, height: lastY + 64, cols, stations: [...stations.values()], routes, overflow };
}

/** Horizontal, 45 degrees into a vertical lane, vertical, 45 degrees out, horizontal. */
function lanePath(x1: number, y1: number, lx: number, x2: number, y2: number, c: number): string {
  const sy = Math.sign(y2 - y1) || 1;
  const s1 = Math.sign(lx - x1) || 1;
  const s2 = Math.sign(x2 - lx) || 1;
  return `M${r(x1)},${r(y1)} H${r(lx - s1 * c)} L${r(lx)},${r(y1 + sy * c)} V${r(y2 - sy * c)} L${r(lx + s2 * c)},${r(y2)} H${r(x2)}`;
}

/** Nearly level connectors: one short 45-degree jog centred on x = gx. */
function jogPath(x1: number, y1: number, gx: number, x2: number, y2: number): string {
  const h = Math.abs(y2 - y1) / 2;
  if (h < 0.05) return `M${r(x1)},${r(y1)} H${r(x2)}`;
  return `M${r(x1)},${r(y1)} H${r(gx - h)} L${r(gx + h)},${r(y2)} H${r(x2)}`;
}

const r = (n: number) => Math.round(n * 10) / 10;
