// Status: run locally
// Routing on the module key, the setup page and its writes, and the changes and audit tabs.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../App';
import { FOOTER } from '../setup/SetupPage';
import { navigations } from '../mock/bridge';
import { mockUrl } from './util';

describe('App routing', () => {
  it.each([
    ['module=tw-proof-panel&issue=VENT-8&step=2', 'What this change reaches'],
    ['module=tw-release-page&step=2', 'Change impact and proof for VENT'],
    ['module=tw-setup-page&step=5', 'Tracewright setup'],
  ])('%s renders its view', async (params, text) => {
    mockUrl(params);
    render(<App />);
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it('an unknown module gets an error, not a blank frame', async () => {
    mockUrl('module=tw-nope');
    render(<App />);
    expect(await screen.findByText(/no view for the module tw-nope/)).toBeTruthy();
  });
});

describe('setup page', () => {
  it('shows the five cards, each tagged Optional, and the footer', async () => {
    mockUrl('module=tw-setup-page&step=5');
    render(<App />);
    for (const title of ['Demo data', 'Trace model', 'Evidence bench', 'Teamwork Graph', 'Health'])
      expect(await screen.findByRole('heading', { name: title })).toBeTruthy();
    expect(screen.queryByText('Required')).toBeNull();
    expect(screen.getAllByText('Optional')).toHaveLength(5);
    expect(screen.getByText(FOOTER)).toBeTruthy();
  });

  it('after seeding: Open VENT right under the banner, references folded away', async () => {
    mockUrl('module=tw-setup-page&step=5');
    render(<App />);
    const open = await screen.findByRole('button', { name: 'Open VENT' });
    const details = screen.getByText('Demo references (23 issues)').closest('details')!;
    expect(details.open).toBe(false);
    // The button comes before the folded references in reading order.
    expect(open.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(screen.getByText('Demo references (23 issues)'));
    expect(details.open).toBe(true);
    await userEvent.click(open);
    expect(navigations).toContainEqual(expect.objectContaining({ moduleKey: 'tw-release-page', projectKey: 'VENT' }));
  });

  it('after seeding: the demo can still be loaded into another project', async () => {
    mockUrl('module=tw-setup-page&step=5');
    render(<App />);
    await screen.findByRole('button', { name: 'Open VENT' });
    await userEvent.click(screen.getByRole('button', { name: 'Use an existing project instead' }));
    await userEvent.click(screen.getByLabelText('Existing project'));
    await userEvent.click(await screen.findByText('Infusion Pump IP-7 (INF)'));
    await userEvent.click(screen.getByRole('button', { name: 'Use an existing project' }));
    expect(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Load into INF' })).toBeTruthy();
  });

  it('Load VX-200 demo asks before creating VENT', async () => {
    mockUrl('module=tw-setup-page&state=fresh');
    render(<App />);
    const load = await screen.findByRole('button', { name: 'Load VX-200 demo' });
    expect(load.getAttribute('aria-pressed')).toBeNull(); // not a toggle
    await userEvent.click(load);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Create project VENT' })).toBeTruthy();
    expect(within(dialog).getByText(/23 fictional issues/)).toBeTruthy();
  });

  it('Use an existing project instead reveals a project picker', async () => {
    mockUrl('module=tw-setup-page&state=fresh');
    render(<App />);
    expect(screen.queryByLabelText('Existing project')).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Use an existing project instead' }));
    const use = screen.getByRole('button', { name: 'Use an existing project' });
    expect(use.hasAttribute('disabled')).toBe(true);
    await userEvent.click(screen.getByLabelText('Existing project'));
    await userEvent.click(await screen.findByText('Infusion Pump IP-7 (INF)'));
    expect(use.hasAttribute('disabled')).toBe(false);
    await userEvent.click(use);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Load into INF' })).toBeTruthy();
  });

  it('Rotate token confirms, then shows the token once', async () => {
    mockUrl('module=tw-setup-page&step=5');
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Rotate token' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Rotate token' }));
    expect(await screen.findByText('New bench token')).toBeTruthy();
    expect(screen.getByText('twb_4pQ7xK2mV9sL0dR8nZ3cY6hT1wF5gJ')).toBeTruthy();
  });

  it('Post run stays disabled until a test is chosen', async () => {
    mockUrl('module=tw-setup-page&step=5');
    render(<App />);
    const post = await screen.findByRole('button', { name: 'Post run' });
    expect(post.hasAttribute('disabled')).toBe(true); // no test chosen yet
  });
});

describe('project tabs', () => {
  it('changes: an empty project gets an empty state with a heading', async () => {
    mockUrl('module=tw-release-page&state=empty&tab=changes');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'No changes recorded yet' })).toBeTruthy();
  });

  it('changes: the cone in the modal says its link states are current', async () => {
    mockUrl('module=tw-release-page&step=3&tab=changes');
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'View impact' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Link states now, not at the time of the change.')).toBeTruthy();
  });

  it('escalate: the irreversible line stands out in a warning', async () => {
    mockUrl('module=tw-release-page&step=2&tab=changes');
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Escalate to semantic' }));
    const dialog = await screen.findByRole('dialog');
    const line = within(dialog).getByText('A semantic change cannot be turned back into an editorial one.');
    const message = line.closest('section');
    expect(message).not.toBe(dialog); // its own section message, not just the dialog
    expect(dialog.contains(message)).toBe(true);
  });

  it('changes: semantic row offers View impact, editorial row offers Escalate to semantic', async () => {
    mockUrl('module=tw-release-page&step=2&tab=changes');
    render(<App />);
    expect(await screen.findByRole('button', { name: 'View impact' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Escalate to semantic' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Escalate to semantic' });
    expect(confirm.hasAttribute('disabled')).toBe(true);
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Changes the alarm meaning.');
    expect(confirm.hasAttribute('disabled')).toBe(false);
  });
});
