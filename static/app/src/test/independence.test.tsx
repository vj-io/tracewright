// Status: run locally
// INDEPENDENCE_VIOLATION is shown inline on the link, with the single-user hint.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { IssuePanel } from '../panel/IssuePanel';
import { mockUrl } from './util';

describe('confirming a link you put in question', () => {
  it('is refused inline with the reason and the setup hint', async () => {
    mockUrl('issue=VENT-8&step=2');
    render(<IssuePanel issueKey="VENT-8" projectKey="VENT" />);
    await userEvent.click((await screen.findAllByRole('button', { name: 'Confirm link' }))[0]);
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Note/), 'Checked against the 10 s delay.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm link' }));

    expect(
      await screen.findByText('You made the change that put this link in question. Someone else must confirm it.'),
    ).toBeTruthy();
    expect(screen.getByText(/Testing alone\? Turn off 'Require an independent reviewer'/)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('succeeds when the independence rule is off', async () => {
    mockUrl('issue=VENT-8&step=2');
    const { invoke } = await import('../mock/bridge');
    const settings = ((await invoke('getSetup')) as { data: { settings: Record<string, unknown> } }).data.settings;
    await invoke('saveSettings', { settings: { ...settings, independenceRule: false } });
    render(<IssuePanel issueKey="VENT-8" projectKey="VENT" />);
    await userEvent.click((await screen.findAllByRole('button', { name: 'Confirm link' }))[0]);
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Note/), 'Checked against the 10 s delay.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm link' }));
    expect(await screen.findByText(/Confirmed by Marco Bianchi/)).toBeTruthy();
    expect(screen.queryByText(/Someone else must confirm it/)).toBeNull();
  });
});
