// Status: run locally
// Setup page, Trace model card: "Edit mapping" checks the labels as typed and saves the whole settings object.
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../api')>();
  return { ...real, call: vi.fn(real.call) };
});

import { call } from '../api';
import { App } from '../App';
import { mockUrl } from './util';

async function retype(field: HTMLElement, text: string) {
  await userEvent.clear(field);
  if (text) await userEvent.type(field, text);
}

describe('Edit mapping', () => {
  it('refuses a label with a space or used twice, then saves the edited mapping and points to Re-index', async () => {
    mockUrl('module=tw-setup-page&step=5');
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit mapping' }));
    const dialog = await screen.findByRole('dialog');
    const save = within(dialog).getByRole('button', { name: 'Save mapping' });
    expect(save.hasAttribute('disabled')).toBe(false);

    const requirement = within(dialog).getByLabelText('Requirement label');
    await retype(requirement, 'sw req');
    expect(within(dialog).getByText('Jira labels cannot contain spaces.')).toBeTruthy();
    expect(save.hasAttribute('disabled')).toBe(true);
    await retype(requirement, '');
    expect(within(dialog).getByText('Enter a label.')).toBeTruthy();
    await retype(requirement, 'TW-HAZARD');
    expect(within(dialog).getAllByText('Each kind and severity needs its own label.')).toHaveLength(2);
    expect(save.hasAttribute('disabled')).toBe(true);

    await retype(requirement, ' sw-req ');
    await retype(within(dialog).getByLabelText('Test issue types'), 'Test Case, , Verification ');
    await retype(within(dialog).getByLabelText('Risk control issue types'), 'Risk Control');
    await retype(within(dialog).getByLabelText('Severity 3 label (most severe)'), 'sev-high');
    expect(save.hasAttribute('disabled')).toBe(false);
    await userEvent.click(save);

    expect(await screen.findByText(/Mapping saved\..*use Re-index project on this card/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const sent = vi.mocked(call).mock.calls.filter(([name]) => name === 'saveSettings');
    expect(sent).toHaveLength(1);
    expect(sent[0][1]).toEqual({
      settings: expect.objectContaining({
        kindLabels: { requirement: 'sw-req', hazard: 'tw-hazard', control: 'tw-control', test: 'tw-test' },
        kindIssueTypes: { requirement: [], hazard: [], control: ['Risk Control'], test: ['Test Case', 'Verification'] },
        severityLabels: { '1': 'tw-sev-1', '2': 'tw-sev-2', '3': 'sev-high' },
        independenceRule: true,
        postImpactRecord: true,
      }),
    });
    // The card shows the saved mapping.
    expect(await screen.findByText('sw-req')).toBeTruthy();
    expect(screen.getByText('Test Case, Verification')).toBeTruthy();
  });
});
