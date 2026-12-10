// Status: generated, not run
// Engine spec section 9: release readiness.
import { describe, expect, it } from 'vitest';
import { computeReadiness } from '../../src/engine/readiness';
import { effectiveSeverity } from '../../src/engine/severity';
import type { Artifact, Change, Evidence, Link } from '../../src/engine/types';
import { loadSeed, PROJECT_ID, r1Change, refOf, seedEvidence, statesOf, VERSION, type Seed } from './seed';

// fixVersion has no default on purpose: passing undefined must mean the whole project.
function readiness(s: Seed, evidence: Evidence[], fixVersion: string | undefined, changes: Change[] = []) {
  return computeReadiness(
    { projectId: PROJECT_ID, fixVersion },
    s.artifacts,
    s.links,
    statesOf(s, evidence, changes),
    effectiveSeverity(s.artifacts, s.links),
  );
}

// Adds an artifact and links to a loaded seed.
function add(s: Seed, artifact: Omit<Artifact, 'projectId' | 'revision'> & { projectId?: string }, links: Link[] = []) {
  s.artifacts.push({ projectId: PROJECT_ID, revision: 1, ...artifact });
  s.links.push(...links);
  s.id[artifact.key] = artifact.id;
}

describe('computeReadiness (spec 9)', () => {
  it('the seed for 2.4.0: 24 units, 23 proven, the R7 gap, 95%, not ready', () => {
    const s = loadSeed();
    const r = readiness(s, seedEvidence(s), VERSION);
    expect(r.counts).toEqual({ units: 24, proven: 23, suspect: 0, failed: 0, unproven: 1 });
    expect(r.percent).toBe(95);
    expect(r.gate).toBe('not-ready');
    expect(r.gaps).toEqual([{ rule: 'NO_TEST', artifactId: s.id.R7 }]);
    expect(r.blockers).toEqual([{ type: 'gap', rule: 'NO_TEST', artifactId: s.id.R7, severity: 1 }]);
  });

  it('scopes links to in-scope requirements plus the mitigates links of the controls they implement', () => {
    const s = loadSeed();
    // R8 is in 2.5.0 only and implements C3, which mitigates H3. T10 verifies it.
    add(s, { id: '10024', key: 'VENT-24', kind: 'requirement', fixVersions: ['2.5.0'] }, [
      { id: '20024', from: '10024', to: s.id.C3, type: 'implements' },
    ]);
    add(s, { id: '10025', key: 'VENT-25', kind: 'test' }, [{ id: '20025', from: '10025', to: '10024', type: 'verifies' }]);
    const run: Evidence = {
      id: 'r', kind: 'run', testId: '10025', result: 'pass', covers: { '10025': 1, '10024': 1 },
      runAt: '2026-12-20T00:00:00Z', recordedAt: '2026-12-20T00:00:00Z',
    };
    const base: Evidence = { ...run, id: 'b', kind: 'baseline', testId: undefined, linkId: '20024', covers: { '10024': 1, [s.id.C3]: 1 } };
    const r = readiness(s, [...seedEvidence(s), run, base], '2.5.0');
    // R8→C3, C3→H3, T10→R8; and the R7 gap is out of this version.
    expect(r.counts).toEqual({ units: 3, proven: 3, suspect: 0, failed: 0, unproven: 0 });
    expect(r.gate).toBe('ready');
    expect(r.percent).toBe(100);
  });

  it('version scope: a requirement outside 2.4.0 with a failing test leaves 2.4.0 unchanged', () => {
    const s = loadSeed();
    add(s, { id: '10024', key: 'VENT-24', kind: 'requirement', fixVersions: ['2.5.0'] });
    add(s, { id: '10025', key: 'VENT-25', kind: 'test' }, [{ id: '20025', from: '10025', to: '10024', type: 'verifies' }]);
    const fail: Evidence = {
      id: 'f', kind: 'run', testId: '10025', result: 'fail', covers: { '10025': 1, '10024': 1 },
      runAt: '2026-12-20T00:00:00Z', recordedAt: '2026-12-20T00:00:00Z',
    };
    const evidence = [...seedEvidence(s), fail];
    expect(readiness(s, evidence, VERSION).counts).toEqual({ units: 24, proven: 23, suspect: 0, failed: 0, unproven: 1 });
    expect(readiness(s, evidence, undefined).counts).toEqual({ units: 25, proven: 23, suspect: 0, failed: 1, unproven: 1 });
  });

  it('NO_CONTROL: a hazard of the project with no mitigates link is a gap', () => {
    const s = loadSeed();
    add(s, { id: '10024', key: 'VENT-24', kind: 'hazard', severity: 2 });
    const r = readiness(s, seedEvidence(s), VERSION);
    expect(r.gaps).toEqual([
      { rule: 'NO_CONTROL', artifactId: '10024' },
      { rule: 'NO_TEST', artifactId: s.id.R7 },
    ]);
    expect(r.counts).toEqual({ units: 25, proven: 23, suspect: 0, failed: 0, unproven: 2 });
    expect(r.percent).toBe(92);
  });

  it('leaves out deleted requirements and other projects', () => {
    const s = loadSeed();
    s.artifacts.find((a) => a.id === s.id.R7)!.deleted = true;
    add(s, { id: '90001', key: 'OTHER-1', kind: 'requirement', projectId: '99999', fixVersions: [VERSION] });
    add(s, { id: '90002', key: 'OTHER-2', kind: 'hazard', projectId: '99999' });
    const r = readiness(s, seedEvidence(s), VERSION);
    expect(r.counts).toEqual({ units: 23, proven: 23, suspect: 0, failed: 0, unproven: 0 });
    expect(r.gate).toBe('ready');
    expect(r.blockers).toEqual([]);
  });

  it('with no units, percent is null and the gate is not ready', () => {
    const r = computeReadiness({ projectId: 'EMPTY' }, [], [], new Map(), new Map());
    expect(r).toEqual({
      counts: { units: 0, proven: 0, suspect: 0, failed: 0, unproven: 0 },
      percent: null,
      gate: 'not-ready',
      blockers: [],
      gaps: [],
    });
  });

  it('orders blockers by effective severity, then key (VENT-9 before VENT-10)', () => {
    const s = loadSeed();
    const r = readiness(s, seedEvidence(s), VERSION, [r1Change(s)]);
    const ref = refOf(s);
    const link = (id: string) => s.links.find((l) => l.id === id)!;
    expect(
      r.blockers.map((b) =>
        b.type === 'link' ? `${ref[link(b.linkId).from]}→${ref[link(b.linkId).to]} ${b.state} ${b.severity}` : `${b.rule} ${ref[b.artifactId]} ${b.severity}`,
      ),
    ).toEqual([
      'R1→C1 suspect 3',
      'R2→R1 suspect 3',
      'R3→R1 suspect 3',
      'T1→R1 suspect 3',
      'T2→R1 suspect 3',
      'T8→R1 suspect 3',
      'NO_TEST R7 1',
    ]);
    expect(r.percent).toBe(70);
  });
});
