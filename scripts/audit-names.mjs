// Status: generated, not run
// ER-26: every module key, function key, Rovo action, MCP tool, resolver, queue, table, label and
// audit action used in manifest.yml or src/ must be in names.json.
// Usage: node scripts/audit-names.mjs [--names <path to names.json>]
import { join } from 'node:path';
import { parse } from 'yaml';
import { finish, lineOf, read, rel, root, sourceFiles } from './source-files.mjs';

const flag = process.argv.indexOf('--names');
const namesPath = flag > 0 ? process.argv[flag + 1] : join(root, 'names.json');
const names = JSON.parse(read(namesPath));
const findings = [];
const has = (list, value) => Array.isArray(list) && list.includes(value);

// ---------- manifest.yml ----------
const manifestPath = join(root, 'manifest.yml');
const manifestText = read(manifestPath);
const manifest = parse(manifestText);
const where = (value) => {
  const i = manifestText.indexOf(String(value));
  return `manifest.yml:${i < 0 ? '?' : lineOf(manifestText, i)}`;
};
const need = (ok, what, value) => {
  if (!ok) findings.push(`${where(value)} ${what} "${value}" is not in names.json`);
};

for (const [type, items] of Object.entries(manifest.modules ?? {})) {
  for (const item of items) {
    if (type === 'function') {
      need(has(names.functions, item.key), 'function key', item.key);
      const handler = String(item.handler ?? '').split('.').pop();
      need(has(names.functions, handler), 'handler export', handler);
    } else if (type === 'action') {
      need(has(names.actions, item.key), 'action key', item.key);
    } else {
      need(has(names.moduleKeys?.[type], item.key), `${type} key`, item.key);
    }
    for (const fn of [item.function, item.resolver?.function, item.datasource?.onConnectionChange?.function]) {
      if (fn) need(has(names.functions, fn), 'function reference', fn);
    }
    if (item.queue) need(has(names.queues, item.queue), 'queue', item.queue);
    if (type === 'rovo:agent') for (const a of item.actions ?? []) need(has(names.actions, a), 'agent action', a);
    if (type === 'rovo:mcp') for (const t of item.tools ?? []) need(has(names.mcpTools, t), 'MCP tool', t);
  }
}
for (const res of manifest.resources ?? []) need(has(names.moduleKeys?.resource, res.key), 'resource key', res.key);

// ---------- src/ ----------
const moduleKeys = Object.values(names.moduleKeys ?? {}).flat();
const files = sourceFiles(['src']);
for (const file of files) {
  const text = read(file);
  const report = (index, what, value) => findings.push(`${rel(file)}:${lineOf(text, index)} ${what} "${value}" is not in names.json`);

  for (const m of text.matchAll(/\btw_[a-z_]+\b/g)) if (!has(names.tables, m[0])) report(m.index, 'table', m[0]);
  for (const m of text.matchAll(/['"`](tw-[a-z0-9-]*[a-z0-9])['"`]/g)) {
    const v = m[1];
    if (!moduleKeys.includes(v) && !has(names.queues, v) && !has(names.labels, v)) report(m.index, 'module key, queue or label', v);
  }
  for (const m of text.matchAll(/\baction:\s*['"]([A-Z_]+)['"]/g)) {
    if (!has(names.auditActions, m[1])) report(m.index, 'audit action', m[1]);
  }
  for (const m of text.matchAll(/\.define\(\s*['"]([A-Za-z]+)['"]/g)) if (!has(names.resolvers, m[1])) report(m.index, 'resolver', m[1]);
  const list = text.match(/RESOLVER_NAMES\s*=\s*\[([\s\S]*?)\]/);
  if (list) {
    for (const m of list[1].matchAll(/['"]([A-Za-z]+)['"]/g)) {
      if (!has(names.resolvers, m[1])) report(list.index + m.index, 'resolver', m[1]);
    }
  }
  for (const m of text.matchAll(/^export (?:const|async function|function) (act[A-Z]\w*)/gm)) {
    if (!has(names.functions, m[1])) report(m.index, 'function export', m[1]);
  }
}
finish('audit:names', findings, files.length + 1);
