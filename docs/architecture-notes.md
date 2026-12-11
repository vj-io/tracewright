# Architecture notes from the build

Status: written with phases 1 and 2 of the platform layer. Covers what the code decided where the specification left room. Nothing here was run on a site; the tests run against in-memory fakes of the adapters.

## Layout

| Path | What |
|---|---|
| `src/index.ts` | Exports every function handler in `manifest.yml` |
| `src/lib/` | `ids.ts` (ULID), `time.ts` (ISO and DATETIME), `envelope.ts` (`ok`, `fail`, `guard`, `AppError`), `token.ts` (SHA-256, constant-time compare, new token), `ledger.ts` (records to engine shapes, `loadProjectGraph`, `linkText`), `views.ts` (permission-filtered views: links, changes, cone), `release.ts` (readiness, plan, `createReverificationTasks`) |
| `src/adapters/` | `sql.ts`, `kvs.ts`, `jira.ts`, `twg.ts`, `queue.ts` |
| `src/migrations/index.ts` | `v001` to `v006`, `migrateSchema()` |
| `src/events/` | `onProductEvent.ts`, `lifecycle.ts` (`enqueueMigration`) |
| `src/consumers/` | `migration.ts` (`runMigration`), `graphSync.ts`, `recompute.ts` (issue, link, evidence, resync and seed events) |
| `src/seed/` | `vx200.ts` (the demo data, equal to `test/fixtures/vx200.json`), `seeder.ts` (`requestSeed`, `runSeed`) |
| `src/scheduled/hourly.ts` | Re-queues the migration while the schema is missing; queues a graph sync when connected; sweeps for missed issue events |
| `src/webtrigger/benchIngest.ts` | Web trigger and `recordRuns()`, shared with `simulateBenchRun` |
| `src/connector/` | `publish.ts` (document builder, batches), `onConnectionChange.ts` |
| `src/resolvers/` | `index.ts` (schema check, account check, envelope), one file per group: `panel.ts`, `release.ts`, `setup.ts`, `audit.ts`; `context.ts` (input and permission checks) |
| `src/actions/index.ts` | The six Rovo actions over stored state |
| `scripts/` | `audit-append-only.mjs`, `audit-names.mjs`, `audit-claims.mjs`, `lint-forge.mjs` |

## Decisions

1. **Records.** `adapters/sql.ts` maps rows to camelCase records with ISO times (`ArtifactRecord`, `LinkRecord`, `ChangeRecord`, `EvidenceRecord`, `ImpactRecord`, `AuditRecord`). Nullable columns are `| null`. `fix_versions` is a `string[]`.
2. **Evidence idempotency.** `insertEvidence` uses `ON DUPLICATE KEY UPDATE evidence_id = evidence_id` and answers whether a row was added. `recordRuns` also looks the run up first.
3. **Bench ingest.** Body-level problems (not JSON, no `runs` array, 0 or more than 50 runs) give 400 `{ error: 'VALIDATION', message }`. Problems with one run reject that run only, with a reason: `INVALID_RUN`, `INVALID_RUN_AT` (not an ISO instant with a zone), `RUN_AT_IN_FUTURE` (more than 5 minutes ahead), `SUMMARY_TOO_LONG`, `UNKNOWN_TEST` (no live artifact of kind `test` with that key), `INVALID_COVERS` (`covers` is not 1 to 50 Jira issue keys mapped to whole revisions of 1 or more), `UNKNOWN_COVERS` (a `covers` key with no live artifact, or a revision above that artifact's current revision). Duplicates count as accepted. An internal failure gives 500 with no detail.
4. **Failed token.** 401 with an empty body and an audit row with action `BENCH_AUTH_FAILED`, actor `bench`, target `tw-bench-ingest`, empty detail. The presented token is never stored.
5. **`graph_status` at insert.** `pending` when publishing is on (`TW_GRAPH_PUBLISH_ENABLED` not `false`), a connection exists and the project is in `graphPublishProjects`; otherwise `skipped`. `graphSync` re-checks the same three conditions, and a `resync` event (sent after a new connection) retries `skipped` runs too.
6. **Covers.** Stored as `{}` by ingest, unless the run declares `covers` (issue key to the revision it tested): ingest maps the keys to issue ids and stores the revisions as sent. Recompute stamps only what the run did not declare: for `{}`, the test at its revision at `runAt` and each item it verifies at the revision the test was written for (the item's revision at the later of the link's `created_at` and the test's latest semantic change, capped at `runAt`); otherwise only the test's own entry. It never changes a declared revision. `simulateBenchRun` declares the current revisions of the test and its items when the admin chooses "Current text", and declares nothing for "Text the test was written for". `graphSync` publishes a run only once `covers` is not empty, so recompute (phase 2) must push `{ type: 'evidence' }` to `tw-graph-sync` after stamping.
7. **Permission filter.** Bulk fetch as the user, not JQL (see `docs/spikes.md` F13). `hiddenCount` counts distinct hidden keys.
8. **Rate limits.** Only `consumerJira` retries a 429: up to 3 attempts, sleeping `Retry-After` seconds (default 5) when it is at most 30 s; otherwise it throws `JiraRateLimitError(retryAfterSeconds)`, which the consumer turns into `retryLater(seconds)`. `appJira` and `userJira` throw `AppError('RATE_LIMITED')` at once.
9. **Teamwork Graph.** One space query, members of up to 4 teams, and the owner's teams when the space has none: at most 6 calls, enforced by a counter. The user selection is only `id`; display names come from an optional `resolveNames` callback (phase 2 can use Jira), otherwise the account id.
10. **Event bodies.** `tw-recompute`: `{ type: 'issue', issueId, eventType, actorAccountId? }`, `{ type: 'link', linkId, sourceIssueId?, destinationIssueId?, eventType }`, `{ type: 'evidence', evidenceId, testIssueId }`, `{ type: 'resync', projectId, nextPageToken? }`, `{ type: 'seed', jobId }`. Pushes carry `concurrency: { key: 'tw-recompute', limit: 1 }`; product events also carry the delay from `TW_RECOMPUTE_DELAY_SECONDS`. `tw-graph-sync`: `{ type: 'evidence' | 'resync' }`. `tw-migration`: `{ trigger }`.
11. **Lint.** `npm run lint:forge` needs `FORGE_CLI` to point at the Atlassian Forge CLI when `forge` on `PATH` is something else (on the build machine it is Foundry). With the placeholder app id it runs the CLI's offline checks only.

## Phase-2 interface (what the engine wiring calls)

- `adapters/sql.ts`: `getArtifact`, `getArtifactByKey`, `getArtifactsByKeys`, `listArtifacts`, `upsertArtifact`, `markArtifactDeleted`, `getLink`, `listLinksByProject`, `listLinksForIssue`, `upsertLink`, `deleteLink`, `insertChange`, `getChange`, `listChangesByIssue`, `listChangesByProject(projectId, limit?)`, `markChangeEscalated`, `insertEvidence`, `getEvidence`, `findRunByExternalId`, `listEvidenceForTests`, `listEvidenceForLinks`, `setEvidenceCovers`, `setEvidenceGraphStatus`, `listEvidenceForGraph`, `countEvidenceByGraphStatus`, `upsertImpact`, `getImpact`, `setImpactComment`, `appendAudit`, `listAudit(projectId, { action?, from?, to?, limit? })`.
- `adapters/kvs.ts`: `getSettings`, `saveSettings`, `DEFAULT_SETTINGS`, `getSchemaVersion`, `setSchemaVersion`, `setPending`, `getPending`, `clearPending`, `getBenchTokenHash`, `setBenchTokenHash`, `getSeedStatus`, `setSeedStatus`, `getTeamCache(projectId, now)`, `setTeamCache`, `getGraphConnection`, `setGraphConnection`, `deleteGraphConnection`.
- `adapters/jira.ts`: `jiraClient(caller, options)` and the instances `appJira`, `userJira`, `consumerJira`, each with `getIssue`, `searchJql`, `searchAll`, `bulkFetch`, `addComment`, `createIssue`, `createIssueLink`, `getIssueLinkTypes`, `getProject`, `createProject`, `createVersion`, `getServerInfo`; `visibleKeys`, `redactRefs`; `JiraError`, `JiraRateLimitError`.
- `adapters/twg.ts`: `getTeamContext({ spaceAri, ownerAri?, now, resolveNames? })`, `jiraProjectAri`, `userAri`, `QUERIES`, `TWG_PAGE_SIZE`, `TWG_MAX_CALLS_PER_VIEW`.
- `adapters/queue.ts`: `pushRecompute(bodies, delayInSeconds?)`, `pushMigration`, `pushGraphSync`, `recomputeDelaySeconds`, `retryLater(seconds)`.
- `webtrigger/benchIngest.ts`: `recordRuns(runs: RunInput[], deps?)` for `simulateBenchRun` (source `simulated`, `actorAccountId` the user).
- `connector/publish.ts`: `buildEvidenceDocument`, `publishDocuments`, `inBatches`, `evidenceDocId`.
- `lib/`: `newId`/`makeUlid`, `toIso`, `toSqlDateTime`, `fromSqlDateTime`, `isIsoInstant`, `ok`, `fail`, `guard`, `AppError`, `sha256Hex`, `tokensEqual`, `newToken`.

## Data flow (phase 2)

Everything heavy runs in the `tw-recompute` consumer, one event at a time (concurrency key `tw-recompute`, limit 1). Resolvers and actions read SQL and KVS, make at most the permission call as the user, write small rows and enqueue.

1. **Jira to the queue.** `onProductEvent` turns issue and link events into `{ type: 'issue' | 'link' }` bodies with the editor's account id (docs/spikes.md F17). The hourly sweep adds `issue` events for issues updated in the last 2 hours whose Jira `updated` is newer than `tw_artifact.updated_at` (at most 200 per run). `getPanel` queues one `issue` event for a labelled issue Tracewright has not seen yet and answers `pending`.
2. **Issue event (`syncIssue`).** Fetch the issue as the app. Gone or no kind label: mark the artifact deleted and remove its links. Otherwise build kind, severity, owner (assignee, else reporter, never an app account), fix versions, content and hash. First sight: register at revision 1 (`ARTIFACT_REGISTERED`). Same hash: upsert only. Different hash: classify with the engine; editorial keeps the revision, semantic adds 1; one `tw_change` row and `CHANGE_EDITORIAL` or `CHANGE_SEMANTIC`. The revision is the larger of the stored revision and the newest change's `toRevision`, so an escalation written by a resolver is never lost.
3. **Links of the issue.** `jiraLinksOf` reads the Jira links source-first (F18); the engine infers the type from the two kinds. New links get `LINK_ADDED` and, for design links, a `baseline` evidence row; links gone from Jira get `LINK_REMOVED`. Then every link touching the issue is re-evaluated with the engine's `linkState`; only the four state columns are written (`setLinkState`), and a change of state is audited `LINK_STATE_CHANGED` with `from` and `to`.
4. **Semantic change.** Readiness before is read from the cached link states before step 3. After the links: refresh `eff_severity` when the graph changed, build the cone (`buildCone`; `totalNodes` counts every item the two walks reach, before the 300-item cap), store `tw_impact` with readiness before and after, then post the change impact record comment once (`record_comment_id` guards it; `IMPACT_RECORD_POSTED`). Clear `pending:<issueId>`.
5. **Evidence event.** Runs come from the bench web trigger, `simulateBenchRun` or the seeder, all through `recordRuns` (`EVIDENCE_RECORDED` with the test key). The consumer stamps the `covers` entries the run did not declare (see Covers above), re-evaluates the test's `verifies` links and pushes `{ type: 'evidence' }` to `tw-graph-sync` when the run waits to be published. For an attestation (`attestLink`) the resolver computes the new state for its answer and queues an `evidence` event; the consumer stores the state.
6. **Resync.** 100 issues per event by JQL `project = <id> ORDER BY key ASC`, each through `syncIssue`; the next page is queued with the page token.
7. **Seed.** `seedDemo` checks issue linking and the mode, writes `seed:status` and queues `{ type: 'seed', jobId }`. `runSeed` creates the project (F19), version 2.4.0, the 23 issues in file order and the 23 links, registers each issue through `syncIssue`, records the nine runs (source `seed`), writes `SEED_LOADED` and queues a resync. Progress is resumable: issues and links already made are kept in `seed:status`.
8. **Reads.** `views.ts` maps records to the shared types for one viewer: `visibleKeys` once per response as the user, hidden items become `{ redacted: true }`, `hiddenCount` counts distinct hidden items. The cone gets its origin prepended as `nodes[0]` (ring 0), and `totalNodes` counts the origin too. `release.ts` builds readiness and the plan with the engine from stored state and the cached team context; `createTasks` and the action `create-reverification-tasks` share `createReverificationTasks`.

## Decisions in phase 2

1. **Audit details name issues by key.** Every link-targeted entry has `detail.link` ("VENT-10 derives VENT-8"); `EVIDENCE_RECORDED` and `GRAPH_PUBLISHED` have `testKey`; `TASKS_CREATED` is one entry per call with `created` (task keys) and `count`; `IMPACT_RECORD_POSTED` has `suspectLinks`; `SEED_LOADED` has `issues`; change entries have `issueKey` and the first reason's `rule`, `before`, `after`. A baseline is recorded inside `LINK_ADDED` (`baselineEvidenceId`), not as its own `EVIDENCE_RECORDED`, because it has no test.
2. **Target types.** As the brief maps them, except `SEED_LOADED` and `REINDEXED`, whose target is a project key: `project`.
3. **Hidden items.** `getPanel` and `getCone` answer `NOT_FOUND` for an item the user cannot see; `listChanges` leaves hidden items out; a plan entry with a hidden end gets a neutral reason, and `createTasks` skips it.
4. **Setup.** Every resolver, `getSetup` included, answers `SETUP_PENDING` until `schema:version` reaches the current version. All setup resolvers except `listProjects` need Jira admin; `simulateBenchRun` too. `listAudit` and `exportAudit` need Browse projects.
5. **Tasks.** Created as the user with the label `tracewright-reverify`, not assigned; the suggested owner is named in the description.
6. **Team context.** `getTeamContext` caches every answer for 15 minutes, `unavailable` included, so a failing graph is not called on every view.

