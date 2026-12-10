// Status: run locally
// Positive control for the mock: its readiness numbers equal names.json scenarioExpected per step.
import { describe, expect, it } from 'vitest';
import names from '../../../../names.json';
import * as S from '../mock/scenario';

const STEPS = [
  ['seed', 0],
  ['afterR6TypoFix', 1],
  ['afterR1Change', 2],
  ['afterT1T2PassT8Fail', 3],
  ['afterT8Pass', 4],
  ['afterThreeLinksConfirmed', 5],
] as const;

describe('mock scenario', () => {
  it.each(STEPS)('%s (step %i) matches scenarioExpected', (name, step) => {
    const want = names.scenarioExpected[name] as Record<string, number | string>;
    const r = S.readiness({ step, flags: new Set() }, S.freshState());
    expect(r.percent).toBe(want.percent);
    for (const k of ['proven', 'suspect', 'failed', 'unproven'] as const)
      if (k in want) expect(r.counts[k], k).toBe(want[k]);
    expect(r.gate).toBe('not-ready'); // R7 has no test in every step
  });
});
