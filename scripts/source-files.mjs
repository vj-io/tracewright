// Status: generated, not run
// Shared by the audit scripts: list source files and report findings with file and line.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export const root = new URL('..', import.meta.url).pathname;

/** Files under the given directories (relative to the repo root) with one of the extensions. */
export function sourceFiles(dirs, extensions = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === 'build' || name === 'dist') continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (extensions.some((ext) => name.endsWith(ext))) out.push(path);
    }
  };
  for (const dir of dirs) {
    const abs = join(root, dir);
    if (existsSync(abs)) walk(abs);
  }
  return out;
}

export const read = (path) => readFileSync(path, 'utf8');
export const rel = (path) => relative(root, path);
export const lineOf = (text, index) => text.slice(0, index).split('\n').length;

/** Prints findings and exits 1 if there are any. */
export function finish(name, findings, checkedCount) {
  for (const f of findings) console.error(`${name}: ${f}`);
  if (findings.length > 0) {
    console.error(`${name}: FAILED with ${findings.length} finding(s) in ${checkedCount} file(s) checked.`);
    process.exit(1);
  }
  console.log(`${name}: passed, ${checkedCount} file(s) checked.`);
}
