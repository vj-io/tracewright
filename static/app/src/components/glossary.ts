// Status: run locally
// One plain definition per Tracewright term. Every help tooltip in the UI reads from this map.
export const GLOSSARY = {
  proven: { term: 'Proven', definition: 'Current evidence or a confirmation supports this link.' },
  suspect: { term: 'Suspect', definition: 'Something this link depends on changed meaning since it was last proven.' },
  failed: { term: 'Failed', definition: 'The latest test run for this link failed.' },
  unproven: { term: 'Unproven', definition: 'Nothing has proven this link yet.' },
  semantic: {
    term: 'Semantic change',
    definition: 'An edit that may change what the requirement means, such as a number, a unit, or “shall” to “may”.',
  },
  editorial: {
    term: 'Editorial change',
    definition: 'An edit that leaves the meaning alone, such as spelling, spacing or formatting.',
  },
  impactCone: {
    term: 'Impact cone',
    definition: 'Everything this change can reach through the links, up to the hazard and down to the tests.',
  },
  readiness: {
    term: 'Readiness',
    definition:
      'The share of this release’s trace links that are proven. A requirement with no test or a hazard with no risk control counts as one more item not proven.',
  },
  gate: { term: 'Gate', definition: 'Ready only when every item counts as proven.' },
  independentReviewer: { term: 'Independent reviewer', definition: 'Someone other than the person who made the change.' },
  highRisk: {
    term: 'High risk',
    definition:
      'A number, unit, limit, shall/must, negation, condition, direction (on/off, open/close) or protected term changed, or a person escalated the change.',
  },
  lowRisk: {
    term: 'Words changed',
    definition:
      'Words changed, but no number, unit, limit, shall/must, negation, condition, direction or protected term. Listed after high-risk changes. Still a change in meaning: its links still need proof.',
  },
} as const;

/** The risk badge words; the CSV export writes the same. */
export const RISK_LABEL = { high: 'High risk', low: 'Words changed' } as const;

export type TermKey = keyof typeof GLOSSARY;

/** "Suspect: Something this link depends on …" for each term, as one plain string. */
export function definitionsText(terms: TermKey[]): string {
  return terms.map((t) => `${GLOSSARY[t].term}: ${GLOSSARY[t].definition}`).join(' ');
}
