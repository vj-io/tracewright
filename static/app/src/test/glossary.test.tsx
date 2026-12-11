// Status: run locally
// Plain-language help: one definition per term, every term placed in the UI, and the help reachable
// by keyboard with the definition exposed to screen readers.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../App';
import { GLOSSARY, type TermKey } from '../components/glossary';
import { mockUrl } from './util';

const SOURCES = Object.values(
  import.meta.glob<string>(['../**/*.tsx', '!./**'], { query: '?raw', import: 'default', eager: true }),
).join('\n');

/** Tabs forward until `match` holds for the focused element; fails after `max` presses. */
async function tabTo(match: (el: Element) => boolean, max = 80): Promise<HTMLElement> {
  for (let i = 0; i < max; i++) {
    await userEvent.tab();
    if (document.activeElement && match(document.activeElement)) return document.activeElement as HTMLElement;
  }
  throw new Error(`no focusable element matched after ${max} Tab presses`);
}

describe('glossary', () => {
  it('has one non-empty definition per term', () => {
    const keys = Object.keys(GLOSSARY) as TermKey[];
    expect(keys).toHaveLength(10);
    for (const k of keys) expect(GLOSSARY[k].definition.length, k).toBeGreaterThan(20);
  });

  it.each(Object.keys(GLOSSARY))('%s is used by a Term or TermHelp in the UI', (key) => {
    const asTerm = new RegExp(`<Term term="${key}"`);
    const inHelp = new RegExp(`<TermHelp terms=\\{\\[[^\\]]*'${key}'`);
    const stateTerm = /<Term term=\{s\} \/>/; // the readiness legend renders the four link states
    const isState = ['proven', 'suspect', 'failed', 'unproven'].includes(key);
    expect(asTerm.test(SOURCES) || inHelp.test(SOURCES) || (isState && stateTerm.test(SOURCES))).toBe(true);
  });

  it('a term in the readiness legend is reachable by Tab, shows its definition and describes itself', async () => {
    mockUrl('module=tw-release-page&step=2');
    render(<App />);
    await screen.findByRole('heading', { name: 'Blockers' });
    const term = await tabTo((el) => el.classList.contains('tw-term') && el.textContent === 'Suspect');
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip.textContent).toBe(GLOSSARY.suspect.definition);
    const described = document.getElementById(term.getAttribute('aria-describedby') ?? '');
    expect(described?.textContent).toBe(GLOSSARY.suspect.definition);
  });

  it('the info icon in the issue panel is reachable by Tab and names its terms for screen readers', async () => {
    mockUrl('module=tw-proof-panel&issue=VENT-8&step=2');
    render(<App />);
    await screen.findByText(/6 links suspect/);
    const icon = await tabTo((el) => el.getAttribute('aria-label')?.startsWith('Semantic change:') ?? false);
    expect(icon.getAttribute('aria-label')).toBe(
      `Semantic change: ${GLOSSARY.semantic.definition} Suspect: ${GLOSSARY.suspect.definition}`,
    );
    expect((await screen.findByRole('tooltip')).textContent).toContain(GLOSSARY.semantic.definition);
  });
});
