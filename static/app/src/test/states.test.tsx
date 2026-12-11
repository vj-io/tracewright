// Status: run locally
// Envelope and loading paths: each error code reaches its designed component.
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { IssuePanel } from '../panel/IssuePanel';
import { ProjectPage } from '../project/ProjectPage';
import { SETUP_RETRY_MS, SETUP_RETRY_WINDOW_MS } from '../hooks';
import { mockUrl } from './util';

const panel = () => render(<IssuePanel issueKey="VENT-8" projectKey="VENT" />);
/** Lets the mock's 200 ms latency and React updates run under fake timers. */
const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('setup pending', () => {
  it('says setup is finishing, retries every 5 s, then shows the panel', async () => {
    vi.useFakeTimers();
    mockUrl('issue=VENT-8&step=2&state=setup-pending');
    panel();
    await tick(300);
    expect(screen.getByText('Tracewright is finishing setup. This takes under a minute after install.')).toBeTruthy();
    expect(screen.getByText('Checking again every 5 seconds.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();

    mockUrl('issue=VENT-8&step=2'); // the database is ready now
    await tick(SETUP_RETRY_MS + 300);
    expect(screen.getByText('What this change reaches')).toBeTruthy();
  });

  it('stops retrying after 2 minutes and keeps Retry', async () => {
    vi.useFakeTimers();
    mockUrl('state=setup-pending');
    panel();
    await tick(SETUP_RETRY_WINDOW_MS + SETUP_RETRY_MS + 1_000);
    expect(screen.getByText(/Still not ready after 2 minutes/)).toBeTruthy();
    expect(screen.queryByText('Checking again every 5 seconds.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });
});

describe('error envelopes', () => {
  it('shows the error sentence, the code and Retry; Retry loads again', async () => {
    mockUrl('issue=VENT-8&step=2&state=error');
    panel();
    expect(await screen.findByText('Tracewright could not load this.')).toBeTruthy();
    expect(screen.getByText('Forge SQL did not answer within 5 seconds.')).toBeTruthy();
    expect(screen.getByText('Error code: INTERNAL')).toBeTruthy();
    mockUrl('issue=VENT-8&step=2');
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('What this change reaches')).toBeTruthy();
  });

  it('rate limited says Jira is busy and retries by itself in 10 s', async () => {
    vi.useFakeTimers();
    mockUrl('issue=VENT-8&step=2&state=rate-limited');
    panel();
    await tick(300);
    expect(screen.getByRole('heading', { name: 'Jira is busy' })).toBeTruthy();
    expect(screen.getByText('Tracewright tries again in 10 s. Nothing is lost in the meantime.')).toBeTruthy();
    expect(screen.queryByLabelText('Retrying')).toBeNull(); // no spinner inside the warning
    mockUrl('issue=VENT-8&step=2');
    await tick(9_000);
    expect(screen.queryByText('What this change reaches')).toBeNull();
    await tick(1_300);
    expect(screen.getByText('What this change reaches')).toBeTruthy();
  });

  it('not a trace item explains how to include the issue', async () => {
    mockUrl('state=not-trace');
    render(<IssuePanel issueKey="VENT-99" projectKey="VENT" />);
    expect(await screen.findByRole('heading', { name: 'This issue is not part of the trace model' })).toBeTruthy();
    for (const label of ['tw-requirement', 'tw-hazard', 'tw-control', 'tw-test']) expect(screen.getByText(label).tagName).toBe('CODE');
    expect(screen.queryByText(/Error code/)).toBeNull();
  });

  it('a project page tab shows the same error component', async () => {
    mockUrl('state=error');
    render(<ProjectPage projectKey="VENT" />);
    expect(await screen.findByText('Error code: INTERNAL')).toBeTruthy();
  });

  it('loading shows the panel skeleton, not a blank area', () => {
    mockUrl('state=loading');
    panel();
    expect(screen.getByTestId('panel-skeleton')).toBeTruthy();
  });
});

describe('panel content', () => {
  it('no links: says so and names the coverage gap', async () => {
    mockUrl('state=no-links');
    render(<IssuePanel issueKey="VENT-14" projectKey="VENT" />);
    expect(await screen.findByRole('heading', { name: 'No trace links yet' })).toBeTruthy();
    expect(screen.getByText('Link this item to a test, a control or a hazard with any Jira link type.')).toBeTruthy();
    expect(screen.getByText('No test verifies this requirement.')).toBeTruthy();
  });

  it('proven by names a run by its summary; the evidence id stays in the Evidence dialog', async () => {
    mockUrl('issue=VENT-8&step=1');
    panel();
    await screen.findAllByText('Proven');
    const text = document.body.textContent ?? '';
    expect(text).toMatch(/Bench run bench-[\w-]+: pass · /);
    expect(text).not.toMatch(/ev-bench-/);
  });

  it('after the R1 change: banner with the rule hit and six suspect links', async () => {
    mockUrl('issue=VENT-8&step=2');
    panel();
    expect(await screen.findByText(/6 links suspect/)).toBeTruthy();
    expect(screen.getByText('20 → 10')).toBeTruthy();
    expect(screen.getAllByText('Suspect').length).toBeGreaterThanOrEqual(6);
    // Design links get Confirm link; a test link only a passing run proves, and every row says which text needs proof.
    expect(screen.getAllByRole('button', { name: 'Confirm link' })).toHaveLength(3);
    expect(screen.getAllByText('Needs a passing run')).toHaveLength(3);
    expect(screen.getAllByText('Needs proof for VENT-8 revision 2')).toHaveLength(6);
  });

  it('editorial change: notice and Escalate to semantic', async () => {
    mockUrl('issue=VENT-13&step=1');
    render(<IssuePanel issueKey="VENT-13" projectKey="VENT" />);
    expect(await screen.findByText('Editorial change: spelling. No links affected.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Escalate to semantic' })).toBeTruthy();
  });
});

describe('change banner', () => {
  it('shows the text before and after the edit on request', async () => {
    mockUrl('module=tw-proof-panel&issue=VENT-8&step=2');
    panel();
    const toggle = await screen.findByRole('button', { name: 'Show the edit' });
    expect(screen.queryByText(/within 10 s of the last detected breath/)).toBeNull();
    await userEvent.click(toggle);
    expect(screen.getByText(/within 20 s of the last detected breath/)).toBeTruthy();
    expect(screen.getByText(/within 10 s of the last detected breath/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Hide the edit' }));
    expect(screen.queryByText(/within 10 s of the last detected breath/)).toBeNull();
  });
});
