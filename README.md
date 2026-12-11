# Tracewright

Tracewright is a Forge app for Jira that shows what a requirement change left unproven. Teams that build safety-critical software keep hazards, risk controls, requirements and tests as linked Jira issues. When a requirement changes, someone has to work out which links no longer prove anything. Tracewright tells a spelling fix from a changed limit by fixed rules, marks the affected links suspect, shows the impact cone, and turns a link back to proven only when evidence for the current text arrives. It supports your quality system; it does not replace it. All demo data is fictional.

Built for Codegeist 2026, category Apps for Specialized Industries. Licence: MIT.

## Screenshots

From the Custom UI running in mock mode against an in-memory copy of the demo scenario (see "Develop"), not captures of a live Jira site.

| File | Shows |
|---|---|
| [project-readiness-step0.png](docs/img/project-readiness-step0.png) | Readiness tab at 95% before any edit |
| [panel-step1-editorial.png](docs/img/panel-step1-editorial.png) | Issue panel after a spelling fix: "Editorial change: spelling. No links affected." |
| [panel-step2-banner-cone.png](docs/img/panel-step2-banner-cone.png) | Issue panel after the 20 s to 10 s edit: banner, suspect links, impact cone |
| [panel-step2-independence-refused.png](docs/img/panel-step2-independence-refused.png) | The author of a change refused as confirmer |
| [project-changes-cone-modal.png](docs/img/project-changes-cone-modal.png) | Impact of one change on the Changes tab |
| [project-readiness-step2.png](docs/img/project-readiness-step2.png) | Readiness tab at 70% |
| [project-plan-step2-ok.png](docs/img/project-plan-step2-ok.png) | Plan tab with suggested owners |
| [project-audit-step5.png](docs/img/project-audit-step5.png) | Audit tab |
| [setup-five-cards.png](docs/img/setup-five-cards.png) | Setup page: demo, trace model, evidence bench, Teamwork Graph, health |
| [setup-graph-connected.png](docs/img/setup-graph-connected.png) | Teamwork Graph card with the connection and accepted count |
| [panel-step2-dark.png](docs/img/panel-step2-dark.png) | Issue panel in the dark theme |

![Readiness at 95%](docs/img/project-readiness-step0.png)
![Impact cone after a semantic change](docs/img/panel-step2-banner-cone.png)
![Setup page](docs/img/setup-five-cards.png)

## How it works

**Trace model.** An issue joins the model by label (`tw-requirement`, `tw-hazard`, `tw-control`, `tw-test`) or by issue type (Requirement, Hazard, Risk Control, Test Case, Test). Links can be of any Jira link type. Tracewright reads each link's meaning from the kinds of issue at its two ends: verifies, implements, mitigates or derives. Hazard severity comes from the labels `tw-sev-1` to `tw-sev-3`. An admin changes the labels and issue types with **Edit mapping** on the Setup page's Trace model card, then re-indexes the project.

**Rule engine.** `src/engine/` is TypeScript with no Forge imports. It normalises the issue summary and description, diffs the old and new text token by token, and classifies the edit. An edit is editorial only when every difference is a format change or a spelling fix. Anything else is semantic. A spelling fix is one word swapped for another one letter apart (one insertion, deletion, substitution or swap of neighbours) where exactly one of the two is an English word, as in "teh" to "the" or "alarn" to "alarm". Two English words one letter apart, such as "prescribe" and "proscribe" or "alarm" and "alarms", are a change of meaning. Two words that are not in the list, such as drug names, part codes and jargon, are a change of meaning too ("Celebrex" to "Cerebrex" names a different drug). A unit written another way right after a number ("20 s", "20 sec", "20 seconds") is a format change. Numbers, units, comparators, modal verbs, negations, logic and direction words are never a spelling fix. The word list, `src/engine/words.json`, holds the headwords of Webster's Second New International Dictionary (1934, public domain) and their inflections and British spellings; `scripts/word-list.mjs` builds it on macOS. The rules that can fire are `NUMBER`, `NUMBER_WORD`, `UNIT`, `COMPARATOR`, `MODAL`, `NEGATION`, `LOGIC`, `DIRECTION`, `PROTECTED_TERM` (a term an admin protects for the project), `WORD_ADDED`, `WORD_REMOVED` and `WORD_CHANGED`. The rule that fired is shown next to the change. A semantic change raises the item's revision by one.

**Risk rank.** Every semantic change makes its links suspect, but not every one is equally urgent. `src/engine/risk.ts` ranks each one from its stored rule hits: **high risk** when a number, unit, comparator, modal verb (shall, must), negation, logic or direction word (including first, last, early, late, loud and quiet) or protected term changed, when the text was too large to compare, or when a person escalated the change; **words changed** when none of those changed. Words changed is a sort order, not a safety verdict: the change is still semantic and its links still need proof. A drug name swapped for another ("heparin" to "insulin") is words changed unless an admin protects drug names as terms, so a team lists its critical names as protected terms. The plan lists high-risk work first within each hazard severity, the Changes tab, readiness legend, CSV export and impact record show the rank, and the Rovo actions and MCP tools state it.

**Proof follows evidence.** Evidence is a verification run, a confirmation by a person, or a baseline. Each piece records which revision of each item it covers. A link is proven when its latest evidence covers the current revision of both ends. A newer revision makes it suspect. A latest result of fail makes it failed. No evidence means unproven. The engine computes this as a pure function of revisions and evidence; the stored state is a cache. A passing run for the new text proves a link again without anyone clearing a flag. A run for old text does not. A bench can name the revision of each item a run tested (`covers`, see "Evidence bench"); a run that names an older revision does not prove the link. Without `covers`, a run is taken to cover the text its test was written for: each item at its revision when the link was made or when the test last changed in meaning, whichever is later, and never later than the run. So a re-run of a test nobody updated after a requirement changed does not prove the new revision; the panel keeps reading "Needs proof for VENT-8 revision 2" until the test is updated and run again or the bench names revision 2. With the independence rule on, an update to the test by the person who changed the requirement does not count: the author of a change cannot re-prove it by editing the test. A link first seen after either end changed meaning gets no baseline: a design link waits for a confirmation, and a test link counts from when its test was first seen, so deleting a link in Jira and making it again re-proves nothing. Only a run proves a test link; a person's confirmation counts for design links (implements, mitigates, derives) only, so a note never turns a failed or suspect test link proven.

**Evidence bench.** A test bench posts runs to the URL shown in Setup, with the token in the `X-Tracewright-Token` header:

```json
{
  "runs": [
    {
      "externalRunId": "bench-2026-12-19-0042",
      "testKey": "VENT-15",
      "result": "pass",
      "runAt": "2026-12-19T06:12:00Z",
      "summary": "Apnoea alarm raised at 8.4 s (limit 10 s)",
      "reportUrl": "https://bench.example/reports/0042",
      "covers": { "VENT-8": 2 }
    }
  ]
}
```

A call carries 1 to 50 runs. `externalRunId` (at most 128 characters), `testKey` (a test Tracewright traces), `result` (`pass` or `fail`) and `runAt` (ISO 8601 with a zone, at most 5 minutes ahead) are required. `summary` (at most 1,000 characters), `reportUrl` (at most 1,024) and `covers` are optional. `covers` maps the issue key of each item the run tested to the revision it tested: 1 to 50 entries, each a whole number from 1 up to the item's current revision. The issue panel shows the current revision ("Revision 2"), and the items in MCP tool and Rovo action answers carry a `revision` (for example `explain-trace` for one issue). Without `covers`, the run covers the test and every item it verifies at their revisions at `runAt`. With `covers`, the declared revisions are kept as sent, the run counts only for the links to the items it names, and the test itself is taken at its revision at `runAt` unless `covers` names it. The answer is `{ "accepted": 1, "rejected": [] }`; a rejected run is listed with its `externalRunId` and a reason: `INVALID_RUN`, `INVALID_RUN_AT`, `RUN_AT_IN_FUTURE`, `SUMMARY_TOO_LONG`, `UNKNOWN_TEST`, `INVALID_COVERS` (not 1 to 50 issue keys with whole revisions of 1 or more) or `UNKNOWN_COVERS` (an item Tracewright does not trace, or a revision above the item's current one). A run sent again with the same test and `externalRunId` is accepted once.

Setup can also simulate a run for a test in the demo project, for trying the app without a bench. The admin chooses what the simulated bench tested: the current text (the run names the current revisions, as a bench does with `covers`) or the text the test was written for (it names none, so a re-run of a test nobody updated does not prove a changed item). It proves links like a real run, but it is refused outside the demo project, and the links table, the evidence dialog and the trace matrix export mark it "simulated" (and seed runs "demo data").

**Independence.** Links between requirements, controls and hazards are re-confirmed by a person with a note. The author of any semantic change on either end since the link was last confirmed is refused (`INDEPENDENCE_VIOLATION`), so a later one-word edit by someone else does not let the original author sign off their own change. An admin can turn the rule off in Setup, and that change goes into the audit log.

**Impact cone.** From a changed item the engine walks up and down the links, at most 4 steps and 300 items. Each ring is weighted by hazard severity (1, 3 or 9) and a decay of 0.7 per ring, which gives the impact score. After a semantic change Tracewright posts a comment on the issue, "Change impact record for VENT-8", unless an admin has turned that off.

**Readiness.** Units are the trace links in scope plus the coverage gaps (a requirement with no test, a hazard with no control). Readiness is proven units over all units. The gate reads "Audit-ready" only when every unit is proven. Blockers are sorted by severity. The plan lists tests to re-run and links to re-confirm, with a suggested owner for each, and can create one Jira task per item.

**Audit.** Every change, state transition, piece of evidence, confirmation, setting change and task creation is written to `tw_audit`. A source check (`npm run audit:append-only`) fails if any code in `src/` has an UPDATE or DELETE on the audit table.

## Architecture

Everything below is in `manifest.yml` at the commit this README describes.

| Module | Key | Job |
|---|---|---|
| `jira:issuePanel` | `tw-proof-panel` | Panel on an issue: links, banner, cone, confirm |
| `jira:issueContext` | `tw-issue-status` | Status in the issue sidebar: link states and the latest change, on every issue |
| `jira:projectPage` | `tw-release-page` | Readiness, Changes, Plan and Audit tabs; CSV export of the trace matrix, changes and audit log |
| `jira:adminPage` | `tw-setup-page` | Demo data, trace model, evidence bench, Teamwork Graph, health |
| `trigger` | `tw-issue-events` | Issue created, updated, deleted; issue link created, deleted |
| `trigger` | `tw-lifecycle` | App installed and upgraded: start the schema migration |
| `consumer` | `tw-recompute-consumer`, `tw-migration-consumer`, `tw-graph-sync-consumer` | Queues `tw-recompute`, `tw-migration`, `tw-graph-sync`, each function with a 900 s timeout |
| `scheduledTrigger` | `tw-hourly` | Retries migration and graph sync; sweeps for missed Jira events |
| `webtrigger` | `tw-bench-ingest` | Test benches post verification runs; a token header is the only gate |
| `sql` | `tw-db` | Forge SQL (MySQL): `tw_artifact`, `tw_link`, `tw_change`, `tw_evidence`, `tw_impact`, `tw_audit` |
| `graph:connector` | `tw-evidence-connector` | Publishes verification runs as `atlassian:document` objects |
| `rovo:agent` | `tw-assessor` | Agent "Tracewright Assessor" |
| `rovo:mcp` | `tw-mcp` | MCP tools: `get-impact-cone`, `list-open-proof`, `get-release-readiness`, `explain-trace`, `plan-reverification`, `check-proposed-edit` |
| `action` | seven keys | The agent's actions; six are read-only and are the MCP tools, `create-reverification-tasks` creates tasks and is agent-only |

Flow. A Jira event marks the issue pending and queues a recompute. The consumer re-reads the issue from Jira as the app, classifies the change, recomputes link states, builds the cone, posts the impact record, and queues a graph sync. Panels and pages read stored results. Every answer is filtered by the asking user's Jira permissions: the backend bulk-fetches the issue keys as that user, and hidden items are shown as hidden with a count.

**Teamwork Graph, read.** The Plan tab runs named GraphQL queries as the signed-in user: `atlassianTeamsBySpace`, `atlassianTeamMembers` and, when the space has no team, `atlassianUserInTeams` for the project lead. At most 6 calls per view, 25 per page, cached for 15 minutes. The result suggests reviewers other than the change author. If the graph is empty or fails, the Plan tab says so and suggests the item owner.

**Teamwork Graph, write.** After an admin connects "Tracewright Evidence" in Atlassian Administration and turns publishing on for a project, each verification run is published through `graph.setObjects` as an `atlassian:document` associated with the Jira keys of the test and the items it covers. Only keys, result and the run summary are published, never requirement text. The document is visible to the Atlassian workspace.

**Rovo agent and MCP.** The manifest ships `rovo:agent` `tw-assessor` with seven actions and `rovo:mcp` `tw-mcp` with six tools. `check-proposed-edit` takes an issue key and proposed text and answers, before anything is saved, whether the edit is editorial or semantic, its risk, which rules fired and which links it would leave unproven; it was checked live through the Rovo agent on the development install on 11 December 2026 (30 s to 45 s on VENT-8: "a semantic change with high risk", five proven links would become suspect). `skills/tracewright/SKILL.md` is an agent skill for third-party agents (Claude Code and others) that tells them to check a proposed edit before changing a requirement and how to use the six tools. The app-level `app.rovo` block, which Atlassian requires for `rovo:mcp` deployments from 5 January 2027, is in the manifest: the online lint that rejected it earlier in the build now reports no issues, and both environments were deployed with it on 11 December 2026 (`docs/spikes.md`, F1). The actions never call Teamwork Graph and never call a language model.

## Install (judges)

[Install Tracewright on your Jira Cloud site](https://developer.atlassian.com/console/install/5958ea93-dc3e-428e-8277-5355c65141c9?signature=AYABePEXlv4FIPpQAN6mzKZnGbgAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB2gMwofTb67fVo5g7evmqPAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJvbZnAZEWqvEm8MowIBEIA7%2Fuaf1MYz1Dr%2Fa41JMtHnV9wbeBv9dZPdWpfT0rA3WWIHk1Xq%2FjJiF4vNIUFH3nKGQ8eDm813J5pEdkgAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFIPrL4pW95uEFODlY5IBNVAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMfLdrXrY562spfk21AgEQgDsnwujulaWqOpFO8fPqep7tQaCpmK16jUxo9GbR9kBoYI8DTIjosBOH5yJB0zeUfftBVus8w3hapQQbaAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAbv6j8gZF%2F8QVu6K%2BoDRU7MAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAyESHmcjdzXOkd2f4ICARCAOwkPdnBpPdcljUNrmww0FhewzdVnJ8D1e4D6KfQn5frqb3%2B0QESU9L%2BHBBr1uWFi6WwuESvD5IuX80yDAgAAAAAMAAAQAAAAAAAAAAAAAAAAADCSNy3gxS4dXn7TGwOeBTz%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKvaNAl5TYkgWDX%2BM6JoOOAJBaq2VsEKAt7UMdhb4F4H3icqhuBiUK5ezJ3%2FSv3UbMXsfgHRZO7ukPJ9L2pY8lCTsk%3D&product=jira) (app id `ari:cloud:ecosystem::app/5958ea93-dc3e-428e-8277-5355c65141c9`). A site where you are a site admin is enough; the Teamwork Graph, Rovo and MCP steps are optional.

Step-by-step testing instructions, with the readiness figure to expect after each step, are in [`JUDGES.md`](JUDGES.md). Steps 1 to 6 were walked end to end on 11 December 2026 on a fresh site installed from this link, on version 2.2.0. The later changes to steps 5 and 6 (the Evidence column, the revision a run must cover) were checked live on the development install the same day, and the step 6 choice of what the bench tested was checked on the production install (version 2.5.0): after a semantic edit, a simulated run of the text the test was written for left the link suspect, and a run of the current text proved it within a minute. On the production install (version 2.8.0) the risk rank, the Setup link and Edit mapping were then checked: VENT-8's number change reads High risk, a VENT-14 rewording reads "Words changed" in the Changes tab, and the readiness legend splits the suspect links ("4 high risk, 0 words changed"). Test links show "Needs a passing run" where design links show Confirm link, and after the author of the VENT-8 change edited the test VENT-15 and a run of the text that test was written for was posted, the VENT-15 link read Suspect, not Proven. On version 2.9.0 a run of the current text then proved that link, and its evidence shows the run's summary. The seed job now processes the demo's bench runs before it reports done; that is covered by the backend tests and has not yet been seen on a fresh site. Version 2.10.0 adds that a link first seen after a change of meaning earns its own proof; that is covered by the backend tests and has not yet been checked live. On version 2.11.0, which lets the demo be loaded again after a first load, the demo was loaded a second time on the production install, into a new project: the job finished with its bench runs processed, and the project page read 95 % when first opened.

## Develop

Needs Node.js and the Atlassian Forge CLI.

```bash
npm ci
npm --prefix static/app ci
FORGE_CLI=/path/to/forge npm run check   # typecheck, tests, UI build, forge lint
```

`FORGE_CLI` is needed when `forge` on your `PATH` is not the Atlassian CLI. With the placeholder app id in `manifest.yml`, `forge lint` runs its offline checks only; a logged-in lint needs `forge register` first.

Run the UI against an in-memory backend, no Jira needed:

```bash
npm --prefix static/app run dev:mock
```

Open `http://127.0.0.1:5173/` with URL parameters: `module` (`tw-proof-panel`, `tw-release-page` or `tw-setup-page`), `issue` (for example `VENT-8`), `step` (0 to 5, the stage of the demo scenario), `tab` (`plan`), `theme` (`dark`) and `state` (comma-separated forced states, listed in `static/app/src/mock/bridge.ts`). Example: `?module=tw-proof-panel&issue=VENT-8&step=2`.

## Tests

| Command | Result at this commit |
|---|---|
| `npm test` | 389 tests in 29 files: 203 rule engine tests in 11 files, plus adapters, resolvers, consumers, actions, web trigger, seeder and scenario |
| `npm --prefix static/app test` | 219 tests in 19 files (jsdom, mock bridge) |
| `npm run audit:claims`, `audit:names`, `audit:append-only` | Source checks: no claim words, canonical names, append-only audit |

`test/backend/scenario.e2e.test.ts` runs the reference scenario in memory with fakes at the adapter boundary and the real seeder, consumers and resolvers: seed 95%, typo fix 95%, 20 s to 10 s 70%, bench runs 75%, a failing test fixed 83%, three confirmations by a second person 95%, one impact record comment in all. Fakes prove the code agrees with itself. The checks that need a real site are listed in `docs/spikes.md` under "Needs a live site to confirm".

## Privacy and data

- Forge SQL holds, per tracked issue: key, title, the normalised summary and description text (kept for the next diff), revision, owner account id, fix versions. It also holds links, changes with the rule that fired, evidence, impact runs and the audit log with actor account ids.
- Forge storage holds settings, the schema version, a hash of the bench token (never the token), the Teamwork Graph connection id and short-lived caches.
- `manifest.yml` has no `permissions.external`: the app makes no outbound calls. It calls Jira and Teamwork Graph through Forge, and nothing else. No language model is used anywhere.
- Publishing to Teamwork Graph is off until an admin connects the connector and turns it on per project. Published documents are visible to the Atlassian workspace.
- The bench URL is public, and the token is its only gate. A refused call is recorded in the audit log.
- Demo data is fictional.

## Limits

- Tracewright reads the issue summary and description only, not custom fields, comments or attachments.
- The spelling rule is only as good as its word list. A real word missing from it, such as a recent coinage, reads as a non-word, so changing it to an English word one letter away is treated as a spelling fix. Every change is listed with the rule that fired and can be escalated to semantic by a user.
- Content over 20,000 characters is classified semantic without a diff.
- Two edits to one issue made within a few seconds of each other are recorded as one change, credited to whoever made the first.
- Similar products exist. Requirements apps for Jira offer suspect links, and quality-system products cover medical-device traceability.
- A bench or CI job that sends `covers` is trusted to have tested the revisions it names; the token is the control. Simulated runs from Setup are accepted only in the demo project.
- Tracewright supports a quality system. It does not make a product meet a regulation or a standard, and it is not a qualified or approved tool.
- Checked live on 11 December 2026: the production build, installed from the sharing link on a fresh site, through `JUDGES.md` steps 1 to 6; a Rovo question and an MCP call on the development install. Not run live: the Teamwork Graph write path (the connector publishes to the whole workspace) and the permission filter for a user who cannot see one of the linked issues. See `docs/spikes.md`.

## Licence

MIT. See [LICENSE](LICENSE). Copyright 2026 Tracewright contributors.
