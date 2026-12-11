// Status: run locally
// The signature visual: the impact cone drawn as a line diagram from the pure layout.
import { useState, type KeyboardEvent } from 'react';
import { Inline, Stack, Text } from '@atlaskit/primitives';
import type { Cone, LinkState } from '@shared/types';
import { openIssue } from '../api';
import { KIND_LABEL, STATE_LABEL, wrapTitle } from '../format';
import { cone as c, stateDash, stateStroke } from '../theme';
import { COLUMNS, GEOMETRY, layoutCone, type Route, type Station } from './layout';

const DRAW_ORDER: Record<LinkState, number> = { proven: 0, unproven: 1, suspect: 2, failed: 3 };
const STROKE = 2.25;
const STROKE_EXPOSED = 1.5;
const HALO = 5.5;
const DIMMED = 0.15;

/** "REQ: Apnoea alarm delay" -> "Apnoea alarm delay"; the column already names the kind. */
export function shortTitle(title: string): string {
  return title.replace(/^[A-Z]{2,6}:\s*/, '');
}

/** Draws at the width it is given; the SVG scales down rather than scrolling sideways. */
export function ConeDiagram({ cone, width }: { cone: Cone; width: number }) {
  const L = layoutCone(cone, width);
  const taken = new Set([...L.stations, ...L.overflow].map((t) => `${t.col}:${t.y}`));
  const [active, setActive] = useState<number | null>(null);
  const incident = (rt: Route) => active !== null && (rt.a.id === active || rt.b.id === active);

  // Groups draw in state order (exposed lines underneath). Inside a group every halo goes down
  // before any stroke, so branches leave a trunk cleanly while crossings read as bridges.
  // While a station is hovered or focused its own lines draw last, on top of the dimmed rest.
  const groups = new Map<string, Route[]>();
  for (const rt of L.routes) groups.set(rt.group, [...(groups.get(rt.group) ?? []), rt]);
  const rank = (rts: Route[]) =>
    (rts.some(incident) ? 100 : 0) + (rts.every((r) => r.exposed) ? 0 : 10) + DRAW_ORDER[rts[0].edge.state];
  const ordered = [...groups.values()].sort((p, q) => rank(p) - rank(q));

  return (
    <svg
      width="100%"
      viewBox={`0 0 ${L.width} ${L.height}`}
      role="group"
      aria-label={`Impact cone diagram with ${L.stations.length} items. Show as list gives the same content as a table.`}
      className="tw-cone"
    >
      {COLUMNS.map((col, i) => {
        const k = L.cols[i];
        return (
          <g key={col.kind}>
            <rect
              x={k.left + GEOMETRY.inset}
              y={0}
              width={k.width - 2 * GEOMETRY.inset}
              height={L.height}
              rx={8}
              style={{ fill: c.bandAlt }}
            />
            <text x={k.stationX - GEOMETRY.r} y={24} className="tw-col-title" style={{ fill: c.textSubtle }}>
              {col.title}
            </text>
          </g>
        );
      })}
      {ordered.map((rts) => (
        <g key={rts[0].group} data-group={rts[0].group}>
          {rts.map((rt) => (
            <path key={`h${rt.edge.linkId}`} d={rt.d} fill="none" strokeLinejoin="round" style={{ stroke: c.surface, strokeWidth: HALO }} />
          ))}
          {rts.map((rt) => (
            <Connector key={rt.edge.linkId} route={rt} dimmed={active !== null && !incident(rt)} />
          ))}
        </g>
      ))}
      {L.stations.map((s) => (
        <StationNode key={s.id} s={s} onActive={setActive} roomBelow={s.y + GEOMETRY.rowH <= L.height - 64 && !taken.has(`${s.col}:${s.y + GEOMETRY.rowH}`)} />
      ))}
      {L.overflow.map((o) => (
        <g key={o.col} transform={`translate(${o.x},${o.y})`} aria-hidden>
          <circle r={GEOMETRY.r} strokeDasharray="2 3" style={{ fill: c.surface, stroke: c.stationExposed, strokeWidth: 2 }} />
          <text x={-GEOMETRY.r} y={26} className="tw-node-key" style={{ fill: c.textSubtle }}>
            {`+${o.count} more`}
          </text>
          <text x={-GEOMETRY.r} y={40} className="tw-node-title" style={{ fill: c.textSubtle }}>
            in the list view
          </text>
        </g>
      ))}
    </svg>
  );
}

function Connector({ route, dimmed }: { route: Route; dimmed: boolean }) {
  const { edge, d, mid, exposed } = route;
  return (
    <g opacity={dimmed ? DIMMED : 1} data-state={edge.state} data-dimmed={dimmed || undefined}>
      <path
        d={d}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={stateDash[edge.state]}
        style={{ stroke: stateStroke[edge.state], strokeWidth: exposed ? STROKE_EXPOSED : STROKE }}
      >
        <title>{`${edge.type}: ${STATE_LABEL[edge.state]}`}</title>
      </path>
      {edge.state === 'failed' ? (
        <g transform={`translate(${mid.x},${mid.y})`} aria-hidden>
          <circle r={6.5} style={{ fill: c.surface, stroke: stateStroke.failed, strokeWidth: 1.5 }} />
          <path d="M-3,-3 L3,3 M3,-3 L-3,3" style={{ stroke: c.cross, strokeWidth: 1.75 }} strokeLinecap="round" />
        </g>
      ) : null}
    </g>
  );
}

function StationNode({ s, onActive, roomBelow }: { s: Station; onActive: (id: number | null) => void; roomBelow: boolean }) {
  const exposed = s.ring >= 2;
  const hidden = s.ref.redacted;
  const key = s.ref.redacted ? 'Hidden item' : s.ref.issueKey;
  // A third title line only where no station or "+n more" sits below in the same column.
  const lines = s.ref.redacted ? [] : wrapTitle(shortTitle(s.ref.title), s.labelWidth, undefined, roomBelow ? 3 : 2);
  const where = s.origin ? 'changed item' : exposed ? `ring ${s.ring}, indirect` : 'ring 1, directly affected';
  const open = () => {
    if (!s.ref.redacted) openIssue(s.ref.issueKey);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      open();
    }
  };
  const ref = s.ref;
  const lx = -GEOMETRY.r;
  return (
    <g
      transform={`translate(${s.x},${s.y})`}
      className={ref.redacted ? 'tw-node' : 'tw-node tw-node-link'}
      data-key={key}
      data-ring={s.ring}
      onMouseEnter={() => onActive(s.id)}
      onMouseLeave={() => onActive(null)}
      onFocus={() => onActive(s.id)}
      onBlur={() => onActive(null)}
      {...(ref.redacted
        ? { 'aria-label': `Hidden item; ${where}` }
        : {
            role: 'link',
            tabIndex: 0,
            'aria-label': `${key}, ${KIND_LABEL[ref.kind]}: ${ref.title}; ${where}. Opens the issue.`,
            onClick: open,
            onKeyDown: onKey,
          })}
    >
      <title>{s.ref.redacted ? 'Hidden by your Jira permissions' : `${s.ref.issueKey}: ${s.ref.title}`}</title>
      <circle className="tw-focus" r={17} fill="none" style={{ stroke: c.focus, strokeWidth: 2 }} />
      {s.origin ? <circle r={13} fill="none" style={{ stroke: c.origin, strokeWidth: 2 }} /> : null}
      <circle
        r={GEOMETRY.r}
        strokeDasharray={hidden ? '3 2.5' : undefined}
        style={{
          fill: s.origin ? c.originFill : c.surface,
          stroke: hidden ? c.hidden : s.origin ? c.origin : exposed ? c.stationExposed : c.station,
          strokeWidth: exposed ? 1.75 : 2.5,
        }}
      />
      {s.origin ? null : (
        <g transform="translate(12,-11)">
          <circle r={7} style={{ fill: exposed ? c.badgeExposed : c.badge }} />
          <text y={3.3} textAnchor="middle" className="tw-badge" style={{ fill: exposed ? c.badgeExposedText : c.badgeText }}>
            {String(s.ring)}
          </text>
        </g>
      )}
      <text x={lx} y={26} className="tw-node-key" style={{ fill: hidden ? c.textSubtle : c.text }}>
        {key}
      </text>
      {lines.length ? (
        <text x={lx} y={40} className="tw-node-title" style={{ fill: c.textSubtle }}>
          {lines.map((line, i) => (
            <tspan key={i} x={lx} dy={i === 0 ? 0 : 13}>
              {line}
            </tspan>
          ))}
        </text>
      ) : null}
    </g>
  );
}

/** What the line styles and markers mean, in words: line states on one row, markers on the next. */
export function ConeLegend() {
  const items: LinkState[] = ['proven', 'suspect', 'failed', 'unproven'];
  return (
    <Stack space="space.075">
      <Inline space="space.200" rowSpace="space.050" shouldWrap alignBlock="center">
        {items.map((st) => (
          <Inline key={st} space="space.075" alignBlock="center">
            <svg width={30} height={12} aria-hidden>
              <path d="M2,6 H28" strokeDasharray={stateDash[st]} strokeLinecap="round" style={{ stroke: stateStroke[st], strokeWidth: STROKE }} />
              {st === 'failed' ? <path d="M12,3 L18,9 M18,3 L12,9" style={{ stroke: c.cross, strokeWidth: 1.5 }} /> : null}
            </svg>
            <Text size="small">{STATE_LABEL[st]}</Text>
          </Inline>
        ))}
      </Inline>
      <Inline space="space.200" rowSpace="space.050" shouldWrap alignBlock="center">
        <Inline space="space.075" alignBlock="center">
          <svg width={18} height={18} aria-hidden>
            <circle cx={9} cy={9} r={7.5} fill="none" style={{ stroke: c.origin, strokeWidth: 1.5 }} />
            <circle cx={9} cy={9} r={4} style={{ fill: c.originFill }} />
          </svg>
          <Text size="small">Changed item</Text>
        </Inline>
        <Inline space="space.075" alignBlock="center">
          <Badge n={1} exposed={false} />
          <Text size="small">Directly affected</Text>
        </Inline>
        <Inline space="space.075" alignBlock="center">
          <Badge n={2} exposed />
          <Text size="small">Further out, not directly linked</Text>
        </Inline>
      </Inline>
    </Stack>
  );
}

function Badge({ n, exposed }: { n: number; exposed: boolean }) {
  return (
    <svg width={16} height={16} aria-hidden>
      <circle cx={8} cy={8} r={7} style={{ fill: exposed ? c.badgeExposed : c.badge }} />
      <text x={8} y={11.3} textAnchor="middle" className="tw-badge" style={{ fill: exposed ? c.badgeExposedText : c.badgeText }}>
        {String(n)}
      </text>
    </svg>
  );
}

