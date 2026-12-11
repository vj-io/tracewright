// Status: run locally
// A run that did not come from a real bench or CI job says so wherever it proves a link.
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { traceMatrixCsv } from '../csv';
import { IssuePanel } from '../panel/IssuePanel';
import { mockUrl } from './util';

describe('evidence source', () => {
  it('labels simulated and demo-data runs in the links table', async () => {
    mockUrl('issue=VENT-8&step=3');
    render(<IssuePanel issueKey="VENT-8" projectKey="VENT" />);
    expect((await screen.findAllByText('Run (simulated from Setup)')).length).toBeGreaterThan(0);
    expect(screen.queryAllByText(/^Run$/)).toHaveLength(0);
  });

  it('marks a simulated run in the trace matrix export', () => {
    const ref = { issueKey: 'VENT-15', redacted: false, effSeverity: 3 };
    const csv = traceMatrixCsv([
      {
        linkId: 'l1',
        type: 'verifies',
        from: ref,
        to: { ...ref, issueKey: 'VENT-8' },
        state: 'proven',
        provenBy: { evidenceId: 'e1', kind: 'run', source: 'simulated', at: '2026-12-11T10:00:00Z', summary: 'Alarm at 29 s' },
      } as never,
    ]);
    expect(csv).toContain('[simulated] Alarm at 29 s');
  });
});
