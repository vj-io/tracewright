// Status: run locally
// ER-08: the engine is pure. No Forge imports, no clock, no randomness, no I/O.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ENGINE_DIR = join(__dirname, '../../src/engine');

const FORBIDDEN: [string, RegExp][] = [
  ['@forge import', /@forge\//],
  ['clock read', /Date\.now\s*\(/],
  ['clock read', /new\s+Date\s*\(\s*\)/],
  ['randomness', /Math\.random\s*\(/],
  ['network call', /\bfetch\s*\(/],
  ['environment read', /process\.env/],
];
// Only relative imports and node:crypto (for the deterministic SHA-256) are allowed.
const IMPORT_RE = /(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]/g;
const ALLOWED_IMPORT = (spec: string) => spec.startsWith('./') || spec.startsWith('../shared/') || spec === 'node:crypto';

function violations(source: string): string[] {
  const found = FORBIDDEN.filter(([, re]) => re.test(source)).map(([name]) => name);
  for (const m of source.matchAll(IMPORT_RE)) {
    const spec = m[1] ?? m[2] ?? m[3];
    if (!ALLOWED_IMPORT(spec)) found.push(`import of ${spec}`);
  }
  return found;
}

describe('engine purity (ER-08)', () => {
  const files = readdirSync(ENGINE_DIR).filter((f) => f.endsWith('.ts'));

  it('scans every engine source file', () => {
    expect(files.sort()).toEqual([
      'classify.ts', 'graph.ts', 'impact.ts', 'index.ts', 'normalize.ts', 'plan.ts', 'proof.ts', 'readiness.ts', 'record.ts',
      'risk.ts', 'severity.ts', 'types.ts',
    ]);
  });

  it('the scanner catches each forbidden pattern (positive control)', () => {
    expect(violations("import { sql } from '@forge/sql';")).toContain('@forge import');
    expect(violations('const t = Date.now();')).toContain('clock read');
    expect(violations('const t = new Date();')).toContain('clock read');
    expect(violations('const r = Math.random();')).toContain('randomness');
    expect(violations("await fetch('https://x');")).toContain('network call');
    expect(violations("import { readFileSync } from 'node:fs';")).toContain('import of node:fs');
    expect(violations("import { createHash } from 'node:crypto';\nconst d = new Date('2026-01-01');")).toEqual([]);
  });

  for (const file of readdirSync(ENGINE_DIR).filter((f) => f.endsWith('.ts'))) {
    it(`${file} has no Forge import, clock, randomness or I/O`, () => {
      expect(violations(readFileSync(join(ENGINE_DIR, file), 'utf8'))).toEqual([]);
    });
  }
});
