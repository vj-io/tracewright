// Status: run locally
// Impact cone: layout geometry, redaction, truncation, list view and navigation.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { COLUMNS, layoutCone } from '../cone/layout';
import { ConeView } from '../cone/ConeView';
import { navigations } from '../mock/bridge';
import * as S from '../mock/scenario';
import names from '../../../../names.json';
import { mockUrl } from './util';

const R1_RING1 = ['VENT-4', 'VENT-9', 'VENT-10', 'VENT-15', 'VENT-16', 'VENT-22']; // C1 R2 R3 T1 T2 T8
const R1_RING2 = ['VENT-1', 'VENT-17', 'VENT-18']; // H1 T3 T4

/** Absolute points of an SVG path made of M, L, H and V commands; anything else fails the test. */
function points(d: string): number[][] {
  const out: number[][] = [];
  for (const [, cmd, args] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const n = args.trim().split(/[\s,]+/).map(Number);
    const [x, y] = out.at(-1) ?? [0, 0];
    if (cmd === 'M' || cmd === 'L') out.push([n[0], n[1]]);
    else if (cmd === 'H') out.push([n[0], y]);
    else if (cmd === 'V') out.push([x, n[0]]);
    else throw new Error(`unexpected path command ${cmd} in ${d}`);
  }
  return out;
}

function coneAt(params: string) {
  const q = mockUrl(params);
  return S.cone(q, S.freshState());
}

describe('layoutCone on the R1 change', () => {
  const cone = coneAt('step=2');
  const L = layoutCone(cone, 640);
  const byKey = new Map(L.stations.map((s) => [s.ref.redacted ? `hidden-${s.id}` : s.ref.issueKey, s]));

  it('matches the scenario: nine items, score 72.9, rings as specified', () => {
    expect(cone.nodes.filter((n) => n.ring > 0)).toHaveLength(names.scenarioExpected.afterR1Change.coneNodes);
    expect(cone.score).toBe(names.scenarioExpected.afterR1Change.score);
    for (const k of R1_RING1) expect(byKey.get(k)?.ring, k).toBe(1);
    for (const k of R1_RING2) expect(byKey.get(k)?.ring, k).toBe(2);
    expect(byKey.get('VENT-8')?.origin).toBe(true);
  });

  it('puts each station in the column of its kind', () => {
    for (const s of L.stations) {
      if (s.ref.redacted) continue;
      expect(COLUMNS[s.col].kind, s.ref.issueKey).toBe(s.ref.kind);
    }
  });

  it('draws one route per edge, using only straight and 45 degree segments', () => {
    expect(L.routes).toHaveLength(cone.edges.length);
    let segments = 0;
    for (const r of L.routes) {
      const pts = points(r.d);
      expect(pts.length, r.d).toBeGreaterThanOrEqual(2);
      for (let i = 1; i < pts.length; i++) {
        const dx = Math.abs(pts[i][0] - pts[i - 1][0]);
        const dy = Math.abs(pts[i][1] - pts[i - 1][1]);
        expect(dx === 0 || dy === 0 || Math.abs(dx - dy) < 0.01, `${r.d} segment ${i}`).toBe(true);
        segments++;
      }
    }
    expect(segments).toBeGreaterThan(L.routes.length); // the check examined real segments
  });

  it('never places two stations on the same spot', () => {
    const spots = new Set(L.stations.map((s) => `${s.x},${s.y}`));
    expect(spots.size).toBe(L.stations.length);
  });
});

describe('ConeView', () => {
  it('redacted items render as "Hidden item" with no key, and the note counts them', async () => {
    const cone = coneAt('step=2&state=redacted');
    render(<ConeView cone={cone} />);
    expect(screen.getAllByText('Hidden item').length).toBe(2);
    expect(screen.getByText('2 items are hidden by your Jira permissions.')).toBeTruthy();
    const hidden = document.querySelectorAll('[aria-label^="Hidden item"]');
    expect(hidden.length).toBe(2);
    for (const el of hidden) expect(el.getAttribute('role')).toBeNull(); // not a link
    expect(document.body.textContent).not.toContain('VENT-16'); // T2 is hidden
  });

  it('a truncated cone says how many items it shows of how many', () => {
    const cone = coneAt('step=2&state=truncated');
    render(<ConeView cone={cone} />);
    expect(screen.getByText(/Showing the 300 highest-impact items of 412\./)).toBeTruthy();
    expect(screen.getByText(/more/)).toBeTruthy();
  });

  it('clicking a station opens the issue through the router', async () => {
    render(<ConeView cone={coneAt('step=2')} />);
    await userEvent.click(screen.getByRole('link', { name: /^VENT-9, Requirement/ }));
    expect(navigations).toContainEqual('/browse/VENT-9');
  });

  it('"Show as list" swaps the diagram for an accessible table', async () => {
    render(<ConeView cone={coneAt('step=2')} />);
    expect(document.querySelector('svg[role="img"], svg')).toBeTruthy();
    await userEvent.click(screen.getByLabelText('Show as list'));
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getAllByRole('row').length).toBe(1 + 10); // header + origin + nine reached
  });
});
