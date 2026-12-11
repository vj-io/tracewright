// Status: run locally
// Readiness: one Blockers table holding open links and coverage gaps, its count matching the
// gate; the success message when only gaps remain; the first-run empty state.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../App';
import { navigations } from '../mock/bridge';
import { mockUrl } from './util';

async function blockersTable() {
  const heading = await screen.findByRole('heading', { name: 'Blockers' });
  const table = screen.getByRole('table');
  const rows = within(table).getAllByRole('row').slice(1); // without the header
  const open = Number(/(\d+) open/.exec(heading.parentElement!.textContent ?? '')?.[1]);
  return { table, rows, open };
}

describe('readiness', () => {
  it.each([
    ['step=0', 1],
    ['step=2', 7],
    ['step=3', 6], // 75%: 18 of 24 proven
    ['step=4', 4], // 83%: 20 of 24 proven
    ['step=5', 1],
  ])('%s: the table holds every open unit and its count equals the gate', async (step, expected) => {
    mockUrl(`module=tw-release-page&${step}`);
    render(<App />);
    const { rows, open } = await blockersTable();
    expect(rows).toHaveLength(expected);
    expect(open).toBe(expected);
    expect(screen.getByText(`Not ready: ${expected} open`)).toBeTruthy();
  });

  it('a coverage gap is a row: lozenge, the item, and "Add a test" as owner', async () => {
    mockUrl('module=tw-release-page&step=2');
    render(<App />);
    const { rows } = await blockersTable();
    const gap = rows.find((r) => r.textContent?.includes('Coverage gap'));
    expect(gap?.textContent).toContain('VENT-14');
    expect(gap?.textContent).toContain('has no test');
    expect(gap?.textContent).toContain('Add a test');
    // Open links carry their owner from the link view.
    expect(rows.filter((r) => r.textContent?.includes('Priya Shah')).length).toBeGreaterThan(0);
  });

  it.each(['step=0', 'step=5'])('%s: only the gap remains, so a success message replaces "No blocking links"', async (step) => {
    mockUrl(`module=tw-release-page&${step}`);
    render(<App />);
    expect(await screen.findByText('All trace links are proven. 1 coverage gap remains: VENT-14 has no test.')).toBeTruthy();
    expect(screen.queryByText(/No blocking links/)).toBeNull();
  });

  it('step=2 shows no success message while links are open', async () => {
    mockUrl('module=tw-release-page&step=2');
    render(<App />);
    await blockersTable();
    expect(screen.queryByText(/All trace links are proven/)).toBeNull();
  });

  it('the percentage and the gate sit together; the explanation is in a tooltip', async () => {
    mockUrl('module=tw-release-page&step=2');
    render(<App />);
    const number = await screen.findByLabelText('70 percent proven');
    expect(number.parentElement?.textContent).toContain('Not ready: 7 open');
    expect(screen.queryByText('Ready means no suspect, failed or unproven links in scope.')).toBeNull();
    // The help icon carries the glossary definitions of readiness and the gate.
    expect(screen.getByLabelText(/^Readiness: The share of this release’s trace links that are proven\. .* Gate: Ready only when/)).toBeTruthy();
  });
});

describe('first run', () => {
  it('an empty project shows the empty state with both routes', async () => {
    mockUrl('module=tw-release-page&state=empty');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'No trace items yet' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Load VX-200 demo' }));
    expect(navigations).toContainEqual(expect.objectContaining({ moduleKey: 'tw-setup-page' }));
    await userEvent.click(screen.getByRole('button', { name: 'Re-index project' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Re-index project' }));
    expect(await screen.findByText('Re-index of VENT queued. Numbers update within a few minutes.')).toBeTruthy();
  });
});
