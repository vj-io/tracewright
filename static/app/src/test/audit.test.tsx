// Status: run locally
// Audit: one plain sentence per event, a sentence for every action in names.json, and the
// enum names kept out of the visible table.
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AuditEntry } from '@shared/types';
import { App } from '../App';
import { AUDIT_EVENTS, auditSentence, sentenceText } from '../project/AuditTab';
import names from '../../../../names.json';
import { mockUrl } from './util';

const entry = (action: string, over: Partial<AuditEntry> = {}): AuditEntry => ({
  auditId: 'aud-1',
  at: '2026-12-10T10:00:00Z',
  actor: 'Priya Shah',
  action,
  targetType: 'link',
  targetId: '20015',
  detail: {},
  ...over,
});

// A detail carrying every field any action reads, so each sentence has something to say.
const RICH = {
  link: 'VENT-10 derives VENT-8',
  from: 'suspect',
  to: 'proven',
  kind: 'requirement',
  result: 'pass',
  source: 'bench',
  rule: 'NUMBER',
  before: '20',
  after: '30',
  issues: 23,
  created: 3,
  suspectLinks: 6,
  reason: 'Changes the alarm meaning.',
  note: 'Still holds.',
  issueKey: 'VENT-8',
};

describe('audit sentences', () => {
  it('names.json lists actions; every one of them has a label and a sentence', () => {
    expect(names.auditActions.length).toBeGreaterThan(10);
    for (const action of names.auditActions) {
      expect(AUDIT_EVENTS[action], `${action} has no sentence`).toBeDefined();
      for (const targetType of ['link', 'issue', 'evidence']) {
        const text = sentenceText(auditSentence(entry(action, { targetType, targetId: targetType === 'issue' ? 'VENT-8' : '20015', detail: RICH })));
        expect(text, action).not.toContain(action); // no enum name
        expect(text.toLowerCase(), action).not.toContain(action.toLowerCase().replace(/_/g, ' ')); // not the fallback
        expect(text, action).not.toContain('20015'); // no internal id
        expect(text.split(' ').length, `${action}: "${text}"`).toBeGreaterThanOrEqual(4);
      }
    }
  });

  it('TASKS_CREATED lists the created keys the backend stores as an array', () => {
    const detail = { created: ['VENT-24', 'VENT-25'], count: 2 };
    expect(sentenceText(auditSentence(entry('TASKS_CREATED', { targetType: 'issue', targetId: 'VENT-8', detail })))).toContain(
      'created 2 tasks from the plan: VENT-24, VENT-25',
    );
  });

  it('an unknown action still reads as a sentence, without crashing', () => {
    expect(sentenceText(auditSentence(entry('SOMETHING_NEW')))).toBe('Priya Shah: something new');
  });

  it('reads like the examples in the review', () => {
    expect(sentenceText(auditSentence(entry('LINK_ATTESTED', { detail: { link: 'VENT-10 derives VENT-8' } })))).toBe(
      'Priya Shah confirmed VENT-10 derives VENT-8',
    );
    const moved = auditSentence(
      entry('LINK_STATE_CHANGED', { actor: undefined, detail: { link: 'VENT-9 derives VENT-8', from: 'suspect', to: 'proven' } }),
    );
    expect(sentenceText(moved)).toBe('Tracewright moved VENT-9 derives VENT-8 from Suspect to Proven');
    expect(moved.parts.filter((p) => typeof p !== 'string')).toHaveLength(2); // two state lozenges
    expect(sentenceText(auditSentence(entry('EVIDENCE_RECORDED', { actor: 'bench', targetType: 'issue', targetId: 'VENT-15', detail: { result: 'fail', source: 'bench' } })))).toBe(
      'The test bench recorded a failing bench run of VENT-15',
    );
  });
});

describe('audit tab', () => {
  it('shows sentences under "Event", filters by "All events", and hides the enum names', async () => {
    mockUrl('module=tw-release-page&step=5&tab=audit');
    render(<App />);
    expect((await screen.findAllByText('Priya Shah confirmed VENT-10 derives VENT-8')).length).toBeGreaterThan(0);
    expect(screen.getByRole('columnheader', { name: 'Event' })).toBeTruthy();
    expect(screen.getByText('All events')).toBeTruthy();
    for (const action of names.auditActions) expect(screen.queryByText(action), action).toBeNull();
    expect(screen.getAllByText('Tracewright moved VENT-9 derives VENT-8 from').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeTruthy();
  });
});
