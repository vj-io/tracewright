// Status: run locally
// The project page links to the Setup page (jira:adminPage) at /jira/settings/apps/<appId>/<environmentId>.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { setupPath } from '../api';
import { navigations, view } from '../mock/bridge';
import { SETUP_FALLBACK, SETUP_HELP } from '../setup/SetupLink';
import { mockUrl } from './util';

const LOCAL_ID = 'ari:cloud:ecosystem::extension/5958ea93-dc3e-428e-8277-5355c65141c9/309af6ea-b712-429c-838c-bfbe81f02a1a/static/tw-release-page';

describe('setupPath', () => {
  it('takes the app id from localId and the environment id from the context', () => {
    expect(setupPath({ localId: LOCAL_ID, environmentId: '309af6ea-b712-429c-838c-bfbe81f02a1a' })).toBe(
      '/jira/settings/apps/5958ea93-dc3e-428e-8277-5355c65141c9/309af6ea-b712-429c-838c-bfbe81f02a1a',
    );
    expect(setupPath({ localId: 'something-else', environmentId: 'env' })).toBeNull();
    expect(setupPath({ localId: LOCAL_ID, environmentId: '' })).toBeNull();
    expect(setupPath({ localId: LOCAL_ID, environmentId: '../x' })).toBeNull();
  });
});

describe('Setup link on the project page', () => {
  it('opens the admin page and says only site admins can open it', async () => {
    mockUrl('module=tw-release-page&step=2');
    render(<App />);
    const link = await screen.findByRole('link', { name: 'Setup' });
    expect(link.getAttribute('href')).toBe('https://example.atlassian.net/jira/settings/apps/mock-app/mock-env');
    expect(link.getAttribute('aria-describedby')).toBe(screen.getByText(SETUP_HELP).id);
    await userEvent.click(link);
    expect(navigations).toContainEqual('/jira/settings/apps/mock-app/mock-env');
  });

  it('is on the first-run screen too', async () => {
    mockUrl('module=tw-release-page&state=empty');
    render(<App />);
    await screen.findByRole('heading', { name: 'No trace items yet' });
    const emptyState = screen.getByRole('heading', { name: 'No trace items yet' }).parentElement!.parentElement!;
    expect(await within(emptyState).findByRole('link', { name: 'Setup' })).toBeTruthy();
  });

  it('names the menu path instead when the context lacks the ids', async () => {
    const real = view.getContext;
    vi.spyOn(view, 'getContext').mockImplementation(async () => ({ ...(await real()), localId: 'unknown' }));
    mockUrl('module=tw-release-page&step=2');
    render(<App />);
    expect(await screen.findByText(SETUP_FALLBACK)).toBeTruthy();
    expect(screen.getByText(SETUP_HELP)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Setup' })).toBeNull();
  });
});
