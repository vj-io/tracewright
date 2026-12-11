// Status: run locally
// The issue sidebar status (tw-issue-status): counts per link state, the latest change, the pointer
// to the full panel, and the designed states.
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../App';
import { GLOSSARY } from '../components/glossary';
import { NOT_TRACED, PANEL_HINT } from '../panel/IssueStatus';
import { mockUrl } from './util';

/** Text as a sighted reader sees it: without the hidden definitions screen readers get. */
function visibleText(el: Element): string {
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll('[hidden]').forEach((h) => h.remove());
  return copy.textContent ?? '';
}

const status = (params: string) => {
  mockUrl(`module=tw-issue-status&${params}`);
  render(<App />);
};

describe('issue sidebar status', () => {
  it('a tracked issue with suspect links: counts per state, the semantic change, the panel pointer', async () => {
    status('issue=VENT-8&step=2');
    expect(await screen.findByText('Suspect 6')).toBeTruthy();
    for (const label of ['Proven 0', 'Failed 0', 'Unproven 0']) expect(screen.getByText(label)).toBeTruthy();
    const line = screen.getByText('Semantic').closest('p')!;
    expect(visibleText(line)).toMatch(/^Semantic: number 20 → 10 · /);
    expect(screen.getByText(PANEL_HINT)).toBeTruthy();
    expect(screen.queryByText(NOT_TRACED)).toBeNull();
    // Each lozenge is a focusable term whose description is its glossary definition.
    const term = screen.getByText('Suspect 6').closest('.tw-term')!;
    expect(term.getAttribute('tabindex')).toBe('0');
    expect(document.getElementById(term.getAttribute('aria-describedby')!)?.textContent).toBe(GLOSSARY.suspect.definition);
  });

  it('after the tests pass again, the counts move: proven, failed and suspect', async () => {
    status('issue=VENT-8&step=3');
    expect(await screen.findByText('Proven 2')).toBeTruthy();
    expect(screen.getByText('Failed 1')).toBeTruthy();
    expect(screen.getByText('Suspect 3')).toBeTruthy();
  });

  it('an editorial change reads "Editorial: spelling"', async () => {
    status('issue=VENT-13&step=1');
    const line = (await screen.findByText('Editorial')).closest('p')!;
    expect(visibleText(line)).toMatch(/^Editorial: spelling · /);
  });

  it('an untracked issue gets one line and no error', async () => {
    status('issue=VENT-99');
    expect(await screen.findByText(NOT_TRACED)).toBeTruthy();
    expect(screen.queryByText(/Error code/)).toBeNull();
    expect(screen.queryByText(PANEL_HINT)).toBeNull();
  });

  it('hidden linked items get the lock note', async () => {
    status('issue=VENT-8&step=2&state=redacted');
    expect(await screen.findByText('Some linked items are hidden by your Jira permissions.')).toBeTruthy();
  });

  it('a recompute in progress says so and keeps the counts', async () => {
    status('issue=VENT-8&step=2&state=recomputing');
    expect(await screen.findByText('Recomputing after your edit…')).toBeTruthy();
    expect(screen.getByText('Suspect 6')).toBeTruthy();
  });

  it('loading shows the skeleton, not a blank area', async () => {
    status('issue=VENT-8&state=loading');
    expect(await screen.findByTestId('status-skeleton')).toBeTruthy();
  });

  it('rate limited says Jira is busy', async () => {
    status('issue=VENT-8&state=rate-limited');
    expect(await screen.findByRole('heading', { name: 'Jira is busy' })).toBeTruthy();
  });

  it('an error shows the error component with Retry', async () => {
    status('issue=VENT-8&state=error');
    expect(await screen.findByText('Error code: INTERNAL')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });
});
