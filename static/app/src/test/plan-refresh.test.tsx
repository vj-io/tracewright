// Status: run locally
// getPlan reads only the cached team context, so a cold cache suggests item owners on the
// first view. PlanTab refreshes the plan once getTeamContext has answered (and filled the cache).
import { render, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

const calls: string[] = [];
let releaseTeam: () => void = () => {};

vi.mock('../api', () => ({
  call: vi.fn(async (name: string) => {
    calls.push(name);
    if (name === 'getTeamContext') {
      await new Promise<void>((resolve) => (releaseTeam = resolve));
      return { ok: true, data: { status: 'ok', teams: [], members: [], fetchedAt: '2026-12-10T10:00:00Z' } };
    }
    return { ok: true, data: [] };
  }),
}));

import { PlanTab } from '../project/PlanTab';

const planCalls = () => calls.filter((c) => c === 'getPlan').length;

it('refreshes the plan once the team context has loaded', async () => {
  render(<PlanTab projectKey="VENT" />);
  await waitFor(() => expect(planCalls()).toBe(1));
  releaseTeam();
  await waitFor(() => expect(planCalls()).toBe(2));
  await new Promise((r) => setTimeout(r, 50));
  expect(planCalls()).toBe(2); // once, not on every render
});
