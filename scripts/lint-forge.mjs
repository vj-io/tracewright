// Status: generated, not run
// `forge lint`, with an offline fallback. The CLI refuses to lint without a login or a registered
// app id, so in those cases this runs the CLI's own manifest schema check and client-side linters directly.
// The offline run does not include the server-side checks (for example scopes needed by API calls).
// FORGE_CLI names the Atlassian Forge CLI binary (default `forge`).
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const cli = process.env.FORGE_CLI || 'forge';

/** The @forge/cli install that owns this binary, found by walking up from its real path. */
function findCliPackage(binary) {
  const which = spawnSync('sh', ['-c', 'command -v "$1"', 'sh', binary], { encoding: 'utf8' });
  const path = which.stdout.trim();
  if (!path) return undefined;
  for (let dir = dirname(realpathSync(path)); dir !== dirname(dir); dir = dirname(dir)) {
    for (const candidate of [join(dir, 'node_modules', '@forge', 'cli'), dir]) {
      const pkg = join(candidate, 'package.json');
      if (existsSync(pkg) && JSON.parse(readFileSync(pkg, 'utf8')).name === '@forge/cli') return candidate;
    }
  }
  return undefined;
}

const cliPackage = findCliPackage(cli);
if (!cliPackage) {
  console.error(`lint:forge: "${cli}" is not the Atlassian Forge CLI. Set FORGE_CLI to its path.`);
  process.exit(1);
}

// Until `forge register` replaces the placeholder app id, the server rejects it, so skip the online run.
const placeholderId = /app\/0{8}-0{4}-0{4}-0{4}-0{12}\b/.test(readFileSync(join(root, 'manifest.yml'), 'utf8'));
if (!placeholderId) {
  const online = spawnSync(cli, ['lint', '--non-interactive'], { cwd: root, encoding: 'utf8' });
  const output = `${online.stdout ?? ''}${online.stderr ?? ''}`;
  if (!/Not logged in/i.test(output)) {
    process.stdout.write(output);
    process.exit(online.status ?? 1);
  }
}

console.log(
  placeholderId
    ? 'lint:forge: manifest.yml has the placeholder app id; running the CLI client-side checks offline.'
    : 'lint:forge: the Forge CLI needs a login for `forge lint`; running its client-side checks offline.',
);
const requireFromCli = createRequire(join(cliPackage, 'package.json'));
const { lint } = requireFromCli('@forge/lint');
const { validate } = requireFromCli('@forge/manifest');
const yaml = requireFromCli('yaml');

process.chdir(root);
const manifestPath = resolve(root, 'manifest.yml');
// The schema check and the manifest linter can report the same problem; each line is printed once.
const errors = new Set();
const warnings = new Set();
const schema = await validate(false, manifestPath);
for (const e of schema.errors ?? []) errors.add(`manifest.yml:${e.line ?? '?'} ${e.message}`);

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (/\.(t|j)sx?$/.test(name)) files.push(path.slice(root.length));
  }
};
if (existsSync(join(root, 'src'))) walk(join(root, 'src'));

// No feature flags offline: every gate reads as off and no runtime is deprecated.
const statsig = new Proxy({}, { get: (_, key) => async () => (key === 'getDeprecatedRuntimes' ? [] : false) });
const logger = { info() {}, warn() {}, error() {}, debug() {}, trace() {}, success() {} };
const manifest = yaml.parse(readFileSync(manifestPath, 'utf8'));
const results = await lint(files, manifest, 'development', logger, statsig, { linter: { mode: 'client-side' } });
for (const r of results) {
  for (const e of r.errors) errors.add(`${r.file ?? ''}:${e.line ?? '?'} ${e.message}`);
  for (const w of r.warnings) warnings.add(`${r.file ?? ''}:${w.line ?? '?'} ${w.message}`);
}
for (const e of errors) console.log(`error   ${e}`);
for (const w of warnings) console.log(`warning ${w}`);
console.log(`lint:forge (offline): ${errors.size} error(s), ${warnings.size} warning(s).`);
process.exit(errors.size > 0 ? 1 : 0);
