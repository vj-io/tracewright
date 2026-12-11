// Status: run locally
// The risk rank in the UI: the badge and its plain help, the Changes tab column and order, the plan,
// the readiness split, and the Impact score help.
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ChangeSummary } from '@shared/types';
import { App } from '../App';
import { SCORE_HELP } from '../cone/ConeView';
import { GLOSSARY, RISK_LABEL } from '../components/glossary';
import { IssuePanel } from '../panel/IssuePanel';
import { byDayThenRisk } from '../project/ChangesTab';
import { riskSplit } from '../project/ReadinessTab';
import { mockUrl } from './util';

/** The glossary definition a focusable badge describes itself with. */
const describedBy = (text: string) => {
  const term = screen.getAllByText(text)[0].closest('.tw-term')!;
  expect(term.getAttribute('tabindex')).toBe('0');
  return document.getElementById(term.getAttribute('aria-describedby')!)?.textContent;
};

describe('risk badge', () => {
  it('the issue panel banner shows High risk for the 20 → 10 s change, with its plain definition', async () => {
    mockUrl('issue=VENT-8&step=2');
    render(<IssuePanel issueKey="VENT-8" projectKey="VENT" />);
    await screen.findByText(/6 links suspect/);
    expect(describedBy(RISK_LABEL.high)).toBe(GLOSSARY.highRisk.definition);
  });

  it('the sidebar status of a words-only item says Words changed', async () => {
    mockUrl('module=tw-issue-status&issue=VENT-14&step=2');
    render(<App />);
    expect(await screen.findByText(RISK_LABEL.low)).toBeTruthy();
    expect(describedBy(RISK_LABEL.low)).toBe(GLOSSARY.lowRisk.definition);
  });
});

describe('Changes tab', () => {
  it('has a Risk column with both ranks, and an Impact score header that explains the score', async () => {
    mockUrl('module=tw-release-page&step=2&tab=changes');
    render(<App />);
    const table = await screen.findByRole('table');
    expect(within(table).getByText(RISK_LABEL.high)).toBeTruthy();
    expect(within(table).getByText(RISK_LABEL.low)).toBeTruthy();
    expect(within(table).getByLabelText(`Impact score: ${SCORE_HELP}`)).toBeTruthy();
    expect(within(table).getByLabelText(`High risk: ${GLOSSARY.highRisk.definition} Words changed: ${GLOSSARY.lowRisk.definition}`)).toBeTruthy();
  });

  it('lists high risk first within a day, days newest first', () => {
    const change = (changeId: string, at: Date, risk?: 'high' | 'low'): ChangeSummary => ({
      changeId,
      issueKey: changeId,
      classification: risk ? 'semantic' : 'editorial',
      ...(risk ? { risk } : {}),
      reasons: [],
      fromRevision: 1,
      toRevision: risk ? 2 : 1,
      at: at.toISOString(),
    });
    const list = [
      change('editorial-today', new Date(2026, 11, 11, 16, 0)),
      change('low-today', new Date(2026, 11, 11, 15, 0), 'low'),
      change('high-today', new Date(2026, 11, 11, 9, 0), 'high'),
      change('high-today-earlier', new Date(2026, 11, 11, 8, 0), 'high'),
      change('low-yesterday', new Date(2026, 11, 10, 23, 0), 'low'),
      change('high-yesterday', new Date(2026, 11, 10, 7, 0), 'high'),
    ];
    expect(byDayThenRisk(list).map((c) => c.changeId)).toEqual([
      'high-today',
      'high-today-earlier',
      'low-today',
      'editorial-today',
      'high-yesterday',
      'low-yesterday',
    ]);
  });
});

describe('plan and readiness', () => {
  it('each plan item from the number change carries the High risk badge', async () => {
    mockUrl('module=tw-release-page&step=2&tab=plan');
    render(<App />);
    await screen.findByText('6 items to re-verify, ordered by severity, then risk.');
    expect(screen.getAllByText(RISK_LABEL.high)).toHaveLength(6);
  });

  it('readiness splits the suspect count by risk', async () => {
    mockUrl('module=tw-release-page&step=2');
    render(<App />);
    expect(await screen.findByText('(6 high risk, 0 words changed)')).toBeTruthy();
    expect(riskSplit({ units: 9, proven: 0, suspect: 9, failed: 0, unproven: 0 }, { high: 6, low: 3 })).toBe('(6 high risk, 3 words changed)');
    expect(riskSplit({ units: 9, proven: 9, suspect: 0, failed: 0, unproven: 0 }, { high: 0, low: 0 })).toBe('');
  });
});
