// Status: run locally
// Teamwork Graph status banners and the plan tab.
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PlanTab, teamBannerText } from '../project/PlanTab';
import type { TeamContext } from '@shared/types';
import { mockUrl } from './util';

const team = (status: TeamContext['status'], teams: TeamContext['teams'] = []): TeamContext => ({
  status,
  teams,
  members: [],
  fetchedAt: '2026-12-10T10:00:00Z',
});

describe('teamBannerText', () => {
  it('has the exact copy for each status', () => {
    expect(teamBannerText(team('ok', [{ id: 't1', name: 'Device Safety' }]))).toBe(
      'Reviewers suggested from team Device Safety (Teamwork Graph).',
    );
    expect(
      teamBannerText(
        team('ok', [
          { id: 't1', name: 'Device Safety' },
          { id: 't2', name: 'Firmware' },
        ]),
      ),
    ).toBe('Reviewers suggested from teams Device Safety, Firmware (Teamwork Graph).');
    expect(teamBannerText(team('empty'))).toBe('No team is linked to this space. Suggesting item owners.');
    expect(teamBannerText(team('unavailable'))).toBe(
      'Teamwork Graph is unavailable right now. Suggesting item owners.',
    );
    expect(teamBannerText(team('skipped'))).toBeNull();
  });
});

describe('PlanTab', () => {
  it('graph unavailable: banner, item owners, and Create tasks', async () => {
    mockUrl('step=2&state=graph-unavailable');
    render(<PlanTab projectKey="VENT" />);
    expect(await screen.findByText('Teamwork Graph is unavailable right now. Suggesting item owners.')).toBeTruthy();
    expect(screen.queryByText('from Teamwork Graph')).toBeNull();
    expect(screen.getByRole('button', { name: 'Create tasks' })).toBeTruthy();
    expect(screen.getByText('6 items to re-verify, ordered by severity, then risk.')).toBeTruthy();
  });

  it('nothing to re-verify after the scenario ends', async () => {
    mockUrl('step=5');
    render(<PlanTab projectKey="VENT" />);
    expect(await screen.findByRole('heading', { name: 'Nothing to re-verify' })).toBeTruthy();
    expect(screen.getByText(/Every link in scope is proven\./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create tasks' })).toBeNull();
  });
});
