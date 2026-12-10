// Status: generated, not run
// The signature visual: the impact cone drawn as a line diagram from the pure layout.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Inline, Text } from '@atlaskit/primitives';
import type { Cone, LinkState } from '@shared/types';
import { openIssue } from '../api';
import { KIND_LABEL, STATE_LABEL, truncate } from '../format';
import { cone as c, stateDash, stateStroke } from '../theme';
import { COLUMNS, GEOMETRY, layoutCone, type Route, type Station } from './layout';

const DRAW_ORDER: Record<LinkState, number> = { proven: 0, unproven: 1, suspect: 2, failed: 3 };

/** "REQ: Apnoea alarm delay" -> "Apnoea alarm delay"; the column already names the kind. */
export function shortTitle(title: string): string {
  return title.replace(/^[A-Z]{2,6}:\s*/, '');
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, width };
}

export function ConeDiagram({ cone }: { cone: Cone }) {
  const { ref, width } = useWidth();
  const L = layoutCone(cone, width);
  const routes = [...L.routes].sort(
    (a, b) => Number(b.exposed) - Number(a.exposed) || DRAW_ORDER[a.edge.state] - DRAW_ORDER[b.edge.state],
  );
  const inset = 12;
  return (
    <div ref={ref} className="tw-cone-scroll">
      <svg
        width={L.width}
        height={L.height}
        viewBox={`0 0 ${L.width} ${L.height}`}
        role="group"
        aria-label={`Impact cone diagram with ${L.stations.length} items. Show as list gives the same content as a table.`}
        className="tw-cone"
      >
        {COLUMNS.map((col, i) => {
          const x0 = GEOMETRY.pad + L.colWidth * i;
          return (
            <g key={col.kind}>
              <rect x={x0 + inset} y={0} width={L.colWidth - 2 * inset} height={L.height} rx={8} style={{ fill: c.bandAlt }} />
              <text x={x0 + L.colWidth / 2} y={20} textAnchor="middle" className="tw-col-title" style={{ fill: c.textSubtle }}>
                {col.title}
              </text>
            </g>
          );
        })}
        {routes.map((rt) => (
          <Connector key={rt.edge.linkId} route={rt} />
        ))}
        {L.stations.map((s) => (
          <StationNode key={s.id} s={s} labelWidth={L.colWidth - 2 * inset - 4} />
        ))}
        {L.overflow.map((o) => (
          <g key={o.col} transform={`translate(${o.x},${o.y})`} aria-hidden>
            <circle r={GEOMETRY.r} strokeDasharray="2 3" style={{ fill: c.surface, stroke: c.stationExposed, strokeWidth: 2 }} />
            <text y={24} textAnchor="middle" className="tw-node-key" style={{ fill: c.textSubtle }}>
              {`+${o.count} more`}
            </text>
            <text y={38} textAnchor="middle" className="tw-node-title" style={{ fill: c.textSubtlest }}>
              in the list view
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

function Connector({ route }: { route: Route }) {
  const { edge, d, mid, exposed } = route;
  return (
    <g opacity={exposed ? 0.55 : 1} data-state={edge.state}>
      <path
        d={d}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={stateDash[edge.state]}
        style={{ stroke: stateStroke[edge.state], strokeWidth: 2.25 }}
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

function StationNode({ s, labelWidth }: { s: Station; labelWidth: number }) {
  const exposed = s.ring >= 2;
  const hidden = s.ref.redacted;
  const key = s.ref.redacted ? 'Hidden item' : s.ref.issueKey;
  const title = s.ref.redacted ? '' : shortTitle(s.ref.title);
  const where = s.origin ? 'changed item' : exposed ? `ring ${s.ring}, exposed` : 'ring 1, directly affected';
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
  return (
    <g
      transform={`translate(${s.x},${s.y})`}
      className={ref.redacted ? 'tw-node' : 'tw-node tw-node-link'}
      data-key={key}
      data-ring={s.ring}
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
          strokeWidth: 2.5,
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
      <text y={25} textAnchor="middle" className="tw-node-key" style={{ fill: hidden || exposed ? c.textSubtle : c.text }}>
        {key}
      </text>
      {title ? (
        <text y={39} textAnchor="middle" className="tw-node-title" style={{ fill: exposed ? c.textSubtlest : c.textSubtle }}>
          {truncate(title, labelWidth)}
        </text>
      ) : null}
    </g>
  );
}

/** What the line styles and badges mean, in words. */
export function ConeLegend() {
  const items: LinkState[] = ['proven', 'suspect', 'failed', 'unproven'];
  return (
    <Inline space="space.200" rowSpace="space.050" shouldWrap alignBlock="center">
      {items.map((st) => (
        <Inline key={st} space="space.075" alignBlock="center">
          <svg width={30} height={12} aria-hidden>
            <path d="M2,6 H28" strokeDasharray={stateDash[st]} strokeLinecap="round" style={{ stroke: stateStroke[st], strokeWidth: 2.25 }} />
            {st === 'failed' ? <path d="M12,3 L18,9 M18,3 L12,9" style={{ stroke: c.cross, strokeWidth: 1.5 }} /> : null}
          </svg>
          <Text size="small">{STATE_LABEL[st]}</Text>
        </Inline>
      ))}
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
        <Text size="small">Exposed (shown, state unchanged)</Text>
      </Inline>
    </Inline>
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
