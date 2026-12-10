# Architecture notes from the build

Status: written with phase 1 of the platform layer. Covers what the code decided where the specification left room. Nothing here was run on a site.

## Layout

| Path | What |
|---|---|
| `src/index.ts` | Exports every function handler in `manifest.yml` |
| `src/lib/` | `ids.ts` (ULID), `time.ts` (ISO and DATETIME), `envelope.ts` (`ok`, `fail`, `guard`, `AppError`), `token.ts` (SHA-256, constant-time compare, new token) |
| `src/adapters/` | `sql.ts`, `kvs.ts`, `jira.ts`, `twg.ts`, `queue.ts` |
| `src/migrations/index.ts` | `v001` to `v006`, `migrateSchema()` |
| `src/events/` | `onProductEvent.ts`, `lifecycle.ts` (`enqueueMigration`) |
| `src/consumers/` | `migration.ts` (`runMigration`), `graphSync.ts`, `recompute.ts` (phase-2 stub) |
| `src/scheduled/hourly.ts` | Re-queues the migration while the schema is missing; queues a graph sync when connected |
| `src/webtrigger/benchIngest.ts` | Web trigger and `recordRuns()`, shared with `simulateBenchRun` |
| `src/connector/` | `publish.ts` (document builder, batches), `onConnectionChange.ts` |
| `src/resolvers/index.ts`, `src/actions/index.ts` | Phase-2 stubs: well-formed `INTERNAL` results, never a throw |
| `scripts/` | `audit-append-only.mjs`, `audit-names.mjs`, `audit-claims.mjs`, `lint-forge.mjs` |

## Decisions

1. **Records.** `adapters/sql.ts` maps rows to camelCase records with ISO times (`ArtifactRecord`, `LinkRecord`, `ChangeRecord`, `EvidenceRecord`, `ImpactRecord`, `AuditRecord`). Nullable columns are `| null`. `fix_versions` is a `string[]`.
2. **Evidence idempotency.** `insertEvidence` uses `ON DUPLICATE KEY UPDATE evidence_id = evidence_id` and answers whether a row was added. `recordRuns` also looks the run up first.
3. **Bench ingest.** Body-level problems (not JSON, no `runs` array, 0 or more than 50 runs) give 400 `{ error: 'VALIDATION', message }`. Problems with one run reject that run only, with a reason: `INVALID_RUN`, `INVALID_RUN_AT` (not an ISO instant with a zone), `RUN_AT_IN_FUTURE` (more than 5 minutes ahead), `SUMMARY_TOO_LONG`, `UNKNOWN_TEST` (no live artifact of kind `test` with that key). Duplicates count as accepted. An internal failure gives 500 with no detail.
4. **Failed token.** 401 with an empty body and an audit row with action `BENCH_AUTH_FAILED`, actor `bench`, target `tw-bench-ingest`, empty detail. The presented token is never stored.
5. **`graph_status` at insert.** `pending` when publishing is on (`TW_GRAPH_PUBLISH_ENABLED` not `false`), a connection exists and the project is in `graphPublishProjects`; otherwise `skipped`. `graphSync` re-checks the same three conditions, and a `resync` event (sent after a new connection) retries `skipped` runs too.
6. **Covers.** Stored as `{}` by ingest. `graphSync` publishes a run only once `covers` is stamped, so recompute (phase 2) must push `{ type: 'evidence' }` to `tw-graph-sync` after stamping.
7. **Permission filter.** Bulk fetch as the user, not JQL (see `docs/spikes.md` F13). `hiddenCount` counts distinct hidden keys.
8. **Rate limits.** Only `consumerJira` retries a 429: up to 3 attempts, sleeping `Retry-After` seconds (default 5) when it is at most 30 s; otherwise it throws `JiraRateLimitError(retryAfterSeconds)`, which the consumer turns into `retryLater(seconds)`. `appJira` and `userJira` throw `AppError('RATE_LIMITED')` at once.
9. **Teamwork Graph.** One space query, members of up to 4 teams, and the owner's teams when the space has none: at most 6 calls, enforced by a counter. The user selection is only `id`; display names come from an optional `resolveNames` callback (phase 2 can use Jira), otherwise the account id.
10. **Event bodies.** `tw-recompute`: `{ type: 'issue', issueId, eventType, actorAccountId? }`, `{ type: 'link', linkId, sourceIssueId?, destinationIssueId?, eventType }`, `{ type: 'evidence', evidenceId, testIssueId }`, `{ type: 'resync', projectId, nextPageToken? }`, `{ type: 'seed', jobId }`. Pushes carry `concurrency: { key: 'tw-recompute', limit: 1 }`; product events also carry the delay from `TW_RECOMPUTE_DELAY_SECONDS`. `tw-graph-sync`: `{ type: 'evidence' | 'resync' }`. `tw-migration`: `{ trigger }`.
11. **Lint.** `npm run lint:forge` needs `FORGE_CLI` to point at the Atlassian Forge CLI when `forge` on `PATH` is something else (on the build machine it is Foundry). With the placeholder app id it runs the CLI's offline checks only.

## Phase-2 interface (what the engine wiring calls)

- `adapters/sql.ts`: `getArtifact`, `getArtifactByKey`, `listArtifacts`, `upsertArtifact`, `markArtifactDeleted`, `getLink`, `listLinksByProject`, `listLinksForIssue`, `upsertLink`, `deleteLink`, `insertChange`, `getChange`, `listChangesByIssue`, `listChangesByProject(projectId, limit?)`, `markChangeEscalated`, `insertEvidence`, `getEvidence`, `findRunByExternalId`, `listEvidenceForTests`, `listEvidenceForLinks`, `setEvidenceCovers`, `setEvidenceGraphStatus`, `listEvidenceForGraph`, `countEvidenceByGraphStatus`, `upsertImpact`, `getImpact`, `setImpactComment`, `appendAudit`, `listAudit(projectId, { action?, from?, to?, limit? })`.
- `adapters/kvs.ts`: `getSettings`, `saveSettings`, `DEFAULT_SETTINGS`, `getSchemaVersion`, `setSchemaVersion`, `setPending`, `getPending`, `clearPending`, `getBenchTokenHash`, `setBenchTokenHash`, `getSeedStatus`, `setSeedStatus`, `getTeamCache(projectId, now)`, `setTeamCache`, `getGraphConnection`, `setGraphConnection`, `deleteGraphConnection`.
- `adapters/jira.ts`: `jiraClient(caller, options)` and the instances `appJira`, `userJira`, `consumerJira`, each with `getIssue`, `searchJql`, `searchAll`, `bulkFetch`, `addComment`, `createIssue`, `createIssueLink`, `getIssueLinkTypes`, `getProject`, `createProject`, `createVersion`, `getServerInfo`; `visibleKeys`, `redactRefs`; `JiraError`, `JiraRateLimitError`.
- `adapters/twg.ts`: `getTeamContext({ spaceAri, ownerAri?, now, resolveNames? })`, `jiraProjectAri`, `userAri`, `QUERIES`, `TWG_PAGE_SIZE`, `TWG_MAX_CALLS_PER_VIEW`.
- `adapters/queue.ts`: `pushRecompute(bodies, delayInSeconds?)`, `pushMigration`, `pushGraphSync`, `recomputeDelaySeconds`, `retryLater(seconds)`.
- `webtrigger/benchIngest.ts`: `recordRuns(runs: RunInput[], deps?)` for `simulateBenchRun` (source `simulated`, `actorAccountId` the user).
- `connector/publish.ts`: `buildEvidenceDocument`, `publishDocuments`, `inBatches`, `evidenceDocId`.
- `lib/`: `newId`/`makeUlid`, `toIso`, `toSqlDateTime`, `fromSqlDateTime`, `isIsoInstant`, `ok`, `fail`, `guard`, `AppError`, `sha256Hex`, `tokensEqual`, `newToken`.
