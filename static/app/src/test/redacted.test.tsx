// Status: run locally
// Redacted ArtifactRefs in tables: "Hidden item", no key, no link, and the hidden-count note.
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { IssuePanel } from '../panel/IssuePanel';
import { ReadinessTab } from '../project/ReadinessTab';
import { mockUrl } from './util';

describe('redacted items in tables', () => {
  it('the readiness blockers list a hidden item without its key and count it', async () => {
    mockUrl('step=2&state=redacted');
    render(<ReadinessTab projectKey="VENT" />);
    expect(await screen.findByText('2 items are hidden by your Jira permissions.')).toBeTruthy();
    const row = screen.getByText('Hidden item').closest('tr')!;
    expect(within(row).getByText('VENT-8')).toBeTruthy();
    expect(within(row).getAllByRole('link').map((a) => a.textContent)).toEqual(['VENT-8']);
    expect(document.body.textContent).not.toContain('VENT-16');
  });

  it('the panel links table shows the hidden end as "Hidden item"', async () => {
    mockUrl('issue=VENT-8&step=2&state=redacted');
    render(<IssuePanel issueKey="VENT-8" projectKey="VENT" />);
    const tables = await screen.findAllByRole('table');
    const links = tables.at(-1)!;
    expect(within(links).getAllByText('Hidden item')).toHaveLength(1);
    expect(links.textContent).not.toContain('VENT-16');
  });
});
