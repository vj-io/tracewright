// Status: generated, not run
// ER-14: no UPDATE or DELETE on tw_audit anywhere in src/. Looks for either word within 80
// characters of the table name, in either order, so string concatenation cannot hide it.
import { finish, lineOf, read, rel, sourceFiles } from './source-files.mjs';

const WINDOW = 80;
const files = sourceFiles(['src']);
const findings = [];
for (const file of files) {
  const text = read(file);
  for (const match of text.matchAll(/\btw_audit\b/g)) {
    const start = Math.max(0, match.index - WINDOW);
    const near = text.slice(start, match.index + match[0].length + WINDOW);
    const verb = near.match(/\b(UPDATE|DELETE|TRUNCATE|REPLACE)\b/i);
    if (verb) findings.push(`${rel(file)}:${lineOf(text, match.index)} ${verb[0]} near tw_audit`);
  }
}
finish('audit:append-only', findings, files.length);
