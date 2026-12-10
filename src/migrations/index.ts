// Status: generated, not run
// Schema migrations v001 to v006, copied verbatim from the data model DDL (section 1).
// Later schema changes add new numbered migrations and never edit these.
import { migrationRunner } from '@forge/sql';
import { setSchemaVersion } from '../adapters/kvs';

export const SCHEMA_VERSION = 6;

export const MIGRATIONS: ReadonlyArray<readonly [name: string, ddl: string]> = [
  [
    'v001_create_tw_artifact',
    `CREATE TABLE IF NOT EXISTS tw_artifact (
  issue_id          VARCHAR(32)  NOT NULL,
  issue_key         VARCHAR(64)  NOT NULL,
  project_id        VARCHAR(32)  NOT NULL,
  project_key       VARCHAR(32)  NOT NULL,
  kind              VARCHAR(16)  NOT NULL,   -- requirement | hazard | control | test
  title             VARCHAR(512) NOT NULL,
  severity          TINYINT      NOT NULL DEFAULT 1,  -- own severity, hazards only
  eff_severity      TINYINT      NOT NULL DEFAULT 1,  -- derived, see engine spec 2.3
  content_text      TEXT         NOT NULL,   -- normalised content, kept for the next diff
  content_hash      CHAR(64)     NOT NULL,
  revision          INT          NOT NULL DEFAULT 1,
  owner_account_id  VARCHAR(128) NULL,       -- assignee, else reporter
  fix_versions      VARCHAR(512) NOT NULL DEFAULT '',  -- version names joined by '|'
  deleted           TINYINT      NOT NULL DEFAULT 0,
  created_at        DATETIME     NOT NULL,
  updated_at        DATETIME     NOT NULL,
  PRIMARY KEY (issue_id),
  KEY idx_artifact_project (project_id, kind),
  KEY idx_artifact_key (issue_key)
);`,
  ],
  [
    'v002_create_tw_link',
    `CREATE TABLE IF NOT EXISTS tw_link (
  link_id               VARCHAR(32) NOT NULL,   -- Jira issue link id
  project_id            VARCHAR(32) NOT NULL,   -- project of the dependent item
  from_issue_id         VARCHAR(32) NOT NULL,   -- dependent
  to_issue_id           VARCHAR(32) NOT NULL,   -- depended-on
  link_type             VARCHAR(16) NOT NULL,   -- verifies | implements | mitigates | derives
  state                 VARCHAR(16) NOT NULL,   -- proven | suspect | failed | unproven (cache)
  suspect_change_id     VARCHAR(26) NULL,       -- change that last made it suspect
  proven_by_evidence_id VARCHAR(26) NULL,
  proven_at             DATETIME    NULL,
  task_issue_key        VARCHAR(64) NULL,       -- re-verification task, if created
  task_for_change_id    VARCHAR(26) NULL,       -- the change that task belongs to
  created_at            DATETIME    NOT NULL,
  updated_at            DATETIME    NOT NULL,
  PRIMARY KEY (link_id),
  KEY idx_link_from (from_issue_id),
  KEY idx_link_to (to_issue_id),
  KEY idx_link_project_state (project_id, state)
);`,
  ],
  [
    'v003_create_tw_change',
    `CREATE TABLE IF NOT EXISTS tw_change (
  change_id         VARCHAR(26)   NOT NULL,
  issue_id          VARCHAR(32)   NOT NULL,
  project_id        VARCHAR(32)   NOT NULL,
  from_revision     INT           NOT NULL,
  to_revision       INT           NOT NULL,   -- equals from_revision for editorial changes
  before_hash       CHAR(64)      NOT NULL,
  after_hash        CHAR(64)      NOT NULL,
  before_text       TEXT          NOT NULL,
  after_text        TEXT          NOT NULL,
  classification    VARCHAR(16)   NOT NULL,   -- editorial | semantic
  reasons           TEXT          NOT NULL,   -- JSON array of { rule, before, after }
  actor_account_id  VARCHAR(128)  NULL,
  escalated_by      VARCHAR(128)  NULL,
  escalation_reason VARCHAR(1024) NULL,
  escalated_at      DATETIME      NULL,
  created_at        DATETIME      NOT NULL,
  PRIMARY KEY (change_id),
  KEY idx_change_issue (issue_id, created_at),
  KEY idx_change_project (project_id, created_at)
);`,
  ],
  [
    'v004_create_tw_evidence',
    `CREATE TABLE IF NOT EXISTS tw_evidence (
  evidence_id       VARCHAR(26)   NOT NULL,
  project_id        VARCHAR(32)   NOT NULL,
  kind              VARCHAR(16)   NOT NULL,   -- run | attestation | baseline
  test_issue_id     VARCHAR(32)   NULL,       -- set for runs
  link_id           VARCHAR(32)   NULL,       -- set for attestations and baselines
  result            VARCHAR(8)    NOT NULL,   -- pass | fail
  source            VARCHAR(16)   NOT NULL,   -- bench | simulated | manual | seed
  external_run_id   VARCHAR(128)  NULL,
  report_url        VARCHAR(1024) NULL,
  summary           VARCHAR(1024) NOT NULL,
  covers            TEXT          NOT NULL,   -- JSON map of issue id to revision
  actor_account_id  VARCHAR(128)  NULL,       -- set for attestations
  run_at            DATETIME      NOT NULL,
  recorded_at       DATETIME      NOT NULL,
  graph_status      VARCHAR(16)   NOT NULL,   -- pending | accepted | rejected | skipped
  graph_external_id VARCHAR(128)  NULL,
  PRIMARY KEY (evidence_id),
  UNIQUE KEY uq_evidence_run (test_issue_id, external_run_id),
  KEY idx_evidence_test (test_issue_id, run_at),
  KEY idx_evidence_link (link_id, run_at)
);`,
  ],
  [
    'v005_create_tw_impact',
    `CREATE TABLE IF NOT EXISTS tw_impact (
  change_id         VARCHAR(26)  NOT NULL,
  issue_id          VARCHAR(32)  NOT NULL,
  project_id        VARCHAR(32)  NOT NULL,
  cone              MEDIUMTEXT   NOT NULL,   -- JSON, see API spec type Cone
  cone_nodes        INT          NOT NULL,
  suspect_links     INT          NOT NULL,
  score             DECIMAL(8,1) NOT NULL,
  truncated         TINYINT      NOT NULL DEFAULT 0,
  readiness_before  INT          NULL,
  readiness_after   INT          NULL,
  record_comment_id VARCHAR(32)  NULL,
  created_at        DATETIME     NOT NULL,
  PRIMARY KEY (change_id),
  KEY idx_impact_issue (issue_id, created_at)
);`,
  ],
  [
    'v006_create_tw_audit',
    `CREATE TABLE IF NOT EXISTS tw_audit (
  audit_id    VARCHAR(26)  NOT NULL,
  project_id  VARCHAR(32)  NULL,
  at          DATETIME     NOT NULL,
  actor       VARCHAR(128) NOT NULL,   -- account id, or 'app', or 'bench'
  action      VARCHAR(48)  NOT NULL,   -- see names.json auditActions
  target      VARCHAR(128) NOT NULL,   -- issue key, link id, change id or evidence id
  detail      TEXT         NOT NULL,   -- JSON
  PRIMARY KEY (audit_id),
  KEY idx_audit_project_at (project_id, at)
);`,
  ],
];

export type MigrationRun = { ok: true; attempts: number; ran: string[] } | { ok: false; attempts: number; error: string };

type Timing = {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  budgetMs?: number;
  pauseMs?: number;
};

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Queues v001 to v006 and runs them, retrying for up to 60 s with 2 s pauses to ride out the
 * limit of 25 DDL statements per minute. Sets schema:version only after a clean run.
 * The runner records each migration it finished, so a retry continues where it stopped.
 */
export async function migrateSchema(timing: Timing = {}): Promise<MigrationRun> {
  const { now = Date.now, sleep = realSleep, budgetMs = 60_000, pauseMs = 2_000 } = timing;
  for (const [name, ddl] of MIGRATIONS) migrationRunner.enqueue(name, ddl);
  const started = now();
  let attempts = 0;
  for (;;) {
    attempts += 1;
    try {
      const ran = await migrationRunner.run();
      await setSchemaVersion(SCHEMA_VERSION);
      return { ok: true, attempts, ran };
    } catch (error) {
      if (now() - started + pauseMs >= budgetMs) {
        return { ok: false, attempts, error: error instanceof Error ? error.message : String(error) };
      }
      await sleep(pauseMs);
    }
  }
}
