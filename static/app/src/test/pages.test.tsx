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
  it('shows the five cards and the footer', async () => {
    mockUrl('module=tw-setup-page&step=5');
    render(<App />);
    for (const title of ['Demo data', 'Trace model', 'Evidence bench', 'Teamwork Graph', 'Health'])
      expect(await screen.findByRole('heading', { name: title })).toBeTruthy();
    expect(screen.getByText(FOOTER)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Open VENT' }));
    expect(navigations).toContainEqual(expect.objectContaining({ moduleKey: 'tw-release-page', projectKey: 'VENT' }));
  });

  it('Load VX-200 demo offers both routes and creating asks first', async () => {
    mockUrl('module=tw-setup-page&state=fresh');
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Load VX-200 demo' }));
    expect(screen.getByRole('button', { name: 'Use an existing project' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Create project VENT' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/23/)).toBeTruthy();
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

  it('audit: append-only entries and Export CSV', async () => {
    mockUrl('module=tw-release-page&step=5&tab=audit');
    render(<App />);
    expect(await screen.findByText('Entries are append-only.')).toBeTruthy();
    expect((await screen.findAllByText('LINK_ATTESTED')).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeTruthy();
  });
});
