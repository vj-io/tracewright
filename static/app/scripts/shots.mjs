// Status: run locally
// Screenshots of every view and designed state, taken from the running mock dev server.
// It starts nothing: run `npm run dev:mock` first. Usage: node scripts/shots.mjs [name-filter]
// Env: SHOTS_BASE (default http://127.0.0.1:5173/), SHOTS_OUT (default ../../../artifacts/ui-shots-r2;
// round 1 lives in ui-shots and is not overwritten).
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const BASE = process.env.SHOTS_BASE ?? 'http://127.0.0.1:5173/';
const OUT = process.env.SHOTS_OUT ?? fileURLToPath(new URL('../../../../artifacts/ui-shots-r2/', import.meta.url));
const only = process.argv[2];
const PANEL = { width: 680, height: 1100 };
const PAGE = { width: 1280, height: 900 };

const panel = (q) => `?module=tw-proof-panel&${q}`;
const project = (q) => `?module=tw-release-page&${q}`;
const setup = (q = '') => `?module=tw-setup-page&${q}`;

const dialog = (page) => page.getByRole('dialog');
const SHOTS = [
  // Issue panel through the scenario.
  { name: 'panel-step0', vp: PANEL, url: panel('issue=VENT-8&step=0') },
  { name: 'panel-step1-editorial', vp: PANEL, url: panel('issue=VENT-13&step=1') },
  { name: 'panel-step2-banner-cone', vp: PANEL, url: panel('issue=VENT-8&step=2') },
  { name: 'panel-step3', vp: PANEL, url: panel('issue=VENT-8&step=3') },
  { name: 'panel-step5', vp: PANEL, url: panel('issue=VENT-8&step=5') },
  { name: 'panel-step2-list-view', vp: PANEL, url: panel('issue=VENT-8&step=2'), act: (p) => p.getByText('Show as list').click() },
  {
    name: 'panel-step2-independence-refused',
    vp: PANEL,
    url: panel('issue=VENT-8&step=2'),
    act: async (p) => {
      await p.getByRole('button', { name: 'Confirm link' }).first().click();
      await dialog(p).getByLabel('Note (required)').fill('Checked the control against the 30 s delay.');
      await dialog(p).getByRole('button', { name: 'Confirm link' }).click();
      await p.getByRole('alert').waitFor();
      await p.getByRole('alert').scrollIntoViewIfNeeded();
    },
  },
  { name: 'panel-step2-escalate-dialog', vp: PANEL, url: panel('issue=VENT-13&step=1'), act: (p) => p.getByRole('button', { name: 'Escalate to semantic' }).click() },
  { name: 'panel-step2-escalate-dialog-dark', vp: PANEL, url: panel('issue=VENT-13&step=1&theme=dark'), act: (p) => p.getByRole('button', { name: 'Escalate to semantic' }).click() },
  { name: 'panel-step2-hover-vent8', vp: PANEL, url: panel('issue=VENT-8&step=2'), act: (p) => p.getByRole('link', { name: /^VENT-9, Requirement/ }).hover() },
  { name: 'panel-step2-narrow-list', vp: { width: 520, height: 1100 }, url: panel('issue=VENT-8&step=2') },
  { name: 'panel-step2-dark', vp: PANEL, url: panel('issue=VENT-8&step=2&theme=dark') },
  // Issue panel forced states.
  { name: 'panel-state-loading', vp: PANEL, url: panel('state=loading'), loading: true },
  { name: 'panel-state-recomputing', vp: PANEL, url: panel('issue=VENT-8&step=2&state=recomputing') },
  { name: 'panel-state-setup-pending', vp: PANEL, url: panel('state=setup-pending') },
  { name: 'panel-state-not-trace', vp: PANEL, url: panel('issue=VENT-99&state=not-trace') },
  { name: 'panel-state-no-links', vp: PANEL, url: panel('state=no-links') },
  { name: 'panel-state-redacted', vp: PANEL, url: panel('issue=VENT-8&step=2&state=redacted') },
  { name: 'panel-state-truncated', vp: PANEL, url: panel('issue=VENT-8&step=2&state=truncated') },
  { name: 'panel-state-error', vp: PANEL, url: panel('state=error') },
  { name: 'panel-state-rate-limited', vp: PANEL, url: panel('state=rate-limited') },
  // Project page.
  { name: 'project-readiness-step0', vp: PAGE, url: project('step=0') },
  { name: 'project-readiness-step2', vp: PAGE, url: project('step=2') },
  { name: 'project-readiness-step3', vp: PAGE, url: project('step=3') },
  { name: 'project-readiness-step5', vp: PAGE, url: project('step=5') },
  { name: 'project-readiness-dark-step2', vp: PAGE, url: project('step=2&theme=dark') },
  { name: 'project-readiness-empty', vp: PAGE, url: project('state=empty') },
  { name: 'project-readiness-redacted', vp: PAGE, url: project('step=2&state=redacted') },
  { name: 'project-changes-step2', vp: PAGE, url: project('step=2&tab=changes') },
  {
    name: 'project-changes-cone-modal',
    vp: PAGE,
    url: project('step=3&tab=changes'),
    act: async (p) => {
      await p.getByRole('button', { name: 'View impact' }).click();
      await dialog(p).getByText('What this change reaches').waitFor();
    },
  },
  { name: 'project-changes-empty', vp: PAGE, url: project('state=empty&tab=changes') },
  { name: 'project-plan-step2-ok', vp: PAGE, url: project('step=2&tab=plan') },
  { name: 'project-plan-step2-unavailable', vp: PAGE, url: project('step=2&tab=plan&state=graph-unavailable') },
  { name: 'project-plan-step2-empty-team', vp: PAGE, url: project('step=2&tab=plan&state=graph-empty') },
  { name: 'project-plan-create-tasks-dialog', vp: PAGE, url: project('step=2&tab=plan'), act: (p) => p.getByRole('button', { name: 'Create tasks' }).click() },
  { name: 'project-plan-nothing', vp: PAGE, url: project('step=5&tab=plan') },
  { name: 'project-audit-step5', vp: PAGE, url: project('step=5&tab=audit') },
  { name: 'project-audit-step5-dark', vp: PAGE, url: project('step=5&tab=audit&theme=dark') },
  { name: 'project-state-setup-pending', vp: PAGE, url: project('state=setup-pending') },
  { name: 'project-state-error', vp: PAGE, url: project('state=error') },
  // Setup page.
  { name: 'setup-five-cards', vp: PAGE, url: setup('step=5') },
  { name: 'setup-five-cards-dark', vp: PAGE, url: setup('step=5&theme=dark') },
  { name: 'setup-fresh', vp: PAGE, url: setup('state=fresh') },
  { name: 'setup-fresh-create-dialog', vp: PAGE, url: setup('state=fresh'), act: (p) => p.getByRole('button', { name: 'Load VX-200 demo' }).click() },
  {
    name: 'setup-fresh-choices',
    vp: PAGE,
    url: setup('state=fresh'),
    act: async (p) => {
      await p.getByRole('button', { name: 'Use an existing project instead' }).click();
      await p.getByLabel('Existing project').click();
      await p.getByText('Infusion Pump IP-7 (INF)').click();
    },
  },
  {
    name: 'setup-references-open',
    vp: PAGE,
    url: setup('step=5'),
    act: (p) => p.getByText('Demo references (23 issues)').click(),
  },
  { name: 'setup-seeding-progress', vp: PAGE, url: setup('state=seeding') },
  { name: 'setup-seed-failed', vp: PAGE, url: setup('state=seed-failed') },
  {
    name: 'setup-token-modal',
    vp: PAGE,
    url: setup('step=5'),
    act: async (p) => {
      await p.getByRole('button', { name: 'Rotate token' }).click();
      await dialog(p).getByRole('button', { name: 'Rotate token' }).click();
      await p.getByText('New bench token').waitFor();
    },
  },
  { name: 'setup-graph-connected', vp: PAGE, url: setup('step=5&state=graph-connected') },
  { name: 'setup-state-setup-pending', vp: PAGE, url: setup('state=setup-pending') },
];

const SPINNERS = '[aria-label="Loading"],[aria-label="Loading Tracewright"],[data-testid="panel-skeleton"]';

async function settle(page, loading) {
  await page.evaluate(() => document.fonts.ready);
  if (!loading) await page.waitForFunction((sel) => !document.querySelector(sel), SPINNERS, { timeout: 10_000 });
  await page.waitForTimeout(450); // modal and lozenge transitions
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const external = new Set();
const problems = [];
const warnings = new Map();
let taken = 0;
try {
  for (const shot of SHOTS.filter((s) => !only || s.name.includes(only))) {
    const ctx = await browser.newContext({ viewport: shot.vp, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (!['127.0.0.1', 'localhost'].includes(u.hostname) && u.protocol.startsWith('http')) external.add(u.origin);
    });
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      const text = m.text();
      // React dev-mode warnings are tallied once per message; real errors fail the run.
      if (text.startsWith('Warning:')) warnings.set(text.split('\n')[0].slice(0, 160), shot.name);
      else problems.push(`${shot.name}: console error: ${text.split('\n')[0].slice(0, 200)}`);
    });
    page.on('pageerror', (e) => problems.push(`${shot.name}: page error: ${e.message.slice(0, 200)}`));
    try {
      await page.goto(BASE + shot.url, { waitUntil: 'domcontentloaded' });
      await settle(page, shot.loading);
      if (shot.act) {
        await shot.act(page);
        await settle(page, false);
      }
      // A modal's blanket covers the viewport only, so dialogs are captured at viewport size.
      const modal = (await page.getByRole('dialog').count()) > 0;
      await page.screenshot({ path: `${OUT}${shot.name}.png`, fullPage: !modal });
      taken++;
      console.log(`ok   ${shot.name}`);
    } catch (e) {
      problems.push(`${shot.name}: ${e.message.split('\n')[0]}`);
      console.log(`FAIL ${shot.name}`);
    }
    await ctx.close();
  }
} finally {
  await browser.close();
}
console.log(`\n${taken} screenshots in ${OUT}`);
console.log(`external origins requested: ${external.size ? [...external].join(', ') : 'none'}`);
if (warnings.size) console.log(`React dev warnings (${warnings.size} distinct):\n  ${[...warnings].map(([w, s]) => `${w}  [first in ${s}]`).join('\n  ')}`);
if (problems.length) {
  console.log(`problems (${problems.length}):\n  ${problems.join('\n  ')}`);
  process.exitCode = 1;
}
