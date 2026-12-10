// Status: run locally
// ER-23: no compliance claims in code, UI strings or the manifest.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { finish, lineOf, read, rel, root, sourceFiles } from './source-files.mjs';

const CLAIM = /\b(compliant|certified|validated|guarantee[sd]?)\b/gi;
// Tests are left out: they spell the forbidden words to check that shipped text never uses them.
const isTest = (f) => /[\\/]test[\\/]|\.test\.tsx?$/.test(f);
const files = [...sourceFiles(['src', 'static/app/src']).filter((f) => !isTest(f)), join(root, 'manifest.yml')].filter((f) => existsSync(f));
const findings = [];
for (const file of files) {
  const text = read(file);
  for (const match of text.matchAll(CLAIM)) findings.push(`${rel(file)}:${lineOf(text, match.index)} "${match[0]}"`);
}
finish('audit:claims', findings, files.length);
