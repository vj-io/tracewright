// Status: run locally
// S3: the admin setup page (module tw-setup-page): five cards and the footer.
import { useEffect, useState } from 'react';
import Button from '@atlaskit/button/new';
import DynamicTable from '@atlaskit/dynamic-table';
import Heading from '@atlaskit/heading';
import Lozenge from '@atlaskit/lozenge';
import { Box, Inline, Stack, Text, xcss } from '@atlaskit/primitives';
import SectionMessage from '@atlaskit/section-message';
import type { Kind, Settings, SetupView, TwgStatus } from '@shared/types';
import { call, type ApiError } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';
import { ResolverView } from '../components/states';
import { Card, RelTime } from '../components/ui';
import { KIND_LABEL } from '../format';
import { useResolver } from '../hooks';
import { BenchCard } from './BenchCard';
import { DemoCard } from './DemoCard';
import { MappingModal } from './MappingModal';
import { ConfirmToggle, ProjectPicker, SubHeading } from './parts';

export const FOOTER = 'Tracewright supports your quality system. It does not replace it.';
const SEED_POLL_MS = 1_500;
const pageStyle = xcss({ maxWidth: '1100px' });

export function SetupPage() {
  const { state, reload, refresh } = useResolver('getSetup', {});
  const running = state.status === 'ok' && state.data.seedJob?.state === 'running';
  useEffect(() => {
    if (!running) return;
    const t = setInterval(refresh, SEED_POLL_MS);
    return () => clearInterval(t);
  }, [running, refresh]);

  return (
    <Box padding="space.300" xcss={pageStyle}>
      <Stack space="space.300">
        <Stack space="space.050">
          <Heading size="large" as="h1">
            Tracewright setup
          </Heading>
          <Text color="color.text.subtle">
            Load the demo, map your trace model, connect a test bench and check that everything is running.
          </Text>
        </Stack>
        <ResolverView state={state} onRetry={reload}>
          {(setup) => <Cards setup={setup} onChanged={refresh} />}
        </ResolverView>
        <Text size="small" color="color.text.subtle">
          {FOOTER}
        </Text>
      </Stack>
    </Box>
  );
}

function Cards({ setup, onChanged }: { setup: SetupView; onChanged: () => void }) {
  const save = async (settings: Settings): Promise<ApiError | null> => {
    const r = await call('saveSettings', { settings });
    if (!r.ok) return r.error;
    onChanged();
    return null;
  };
  return (
    <Stack space="space.300">
      <DemoCard setup={setup} onChanged={onChanged} />
      <TraceModelCard setup={setup} save={save} />
      <BenchCard setup={setup} />
      <GraphCard setup={setup} save={save} />
      <HealthCard setup={setup} />
    </Stack>
  );
}

// ---- Card 2: trace model ------------------------------------------------------------------

const KINDS: Kind[] = ['requirement', 'hazard', 'control', 'test'];

function TraceModelCard({ setup, save }: { setup: SetupView; save: (s: Settings) => Promise<ApiError | null> }) {
  const s = setup.settings;
  const [project, setProject] = useState(setup.seed?.projectKey ?? '');
  const [confirming, setConfirming] = useState(false);
  const [queued, setQueued] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [mapped, setMapped] = useState(false);
  const key = project.trim().toUpperCase();
  return (
    <Card title="Trace model" need="optional">
      <Text as="p">
        Issues join the trace model by label or by issue type. Links between them can be of any Jira link type:
        Tracewright reads their meaning from the kinds at each end.
      </Text>
      <DynamicTable
        head={{
          cells: [
            { key: 'kind', content: 'Kind', width: 25 },
            { key: 'label', content: 'Label', width: 35 },
            { key: 'types', content: 'Issue types', width: 40 },
          ],
        }}
        rows={KINDS.map((k) => ({
          key: k,
          cells: [
            { key: 'kind', content: KIND_LABEL[k] },
            { key: 'label', content: <code>{s.kindLabels[k]}</code> },
            {
              key: 'types',
              content: s.kindIssueTypes[k].length ? s.kindIssueTypes[k].join(', ') : <Text color="color.text.subtle">Any type with the label</Text>,
            },
          ],
        }))}
      />
      <Text as="p">
        Hazard severity labels: <code>{s.severityLabels['1']}</code>, <code>{s.severityLabels['2']}</code> and{' '}
        <code>{s.severityLabels['3']}</code> (3 is the most severe).
      </Text>
      <Box>
        <Button onClick={() => setEditing(true)}>Edit mapping</Button>
      </Box>
      {mapped ? (
        <SectionMessage appearance="success">
          <Text as="p">
            Mapping saved. Issues are read with it as they change. To re-read existing issues now, use Re-index project
            on this card.
          </Text>
        </SectionMessage>
      ) : null}
      {editing ? (
        <MappingModal
          settings={s}
          onClose={() => setEditing(false)}
          onSave={async (next) => {
            const err = await save(next);
            if (!err) {
              setEditing(false);
              setMapped(true);
            }
            return err;
          }}
        />
      ) : null}
      <Stack space="space.200">
        <ConfirmToggle
          label="Require an independent reviewer"
          description="The person who made a change cannot confirm the links that change put in question."
          checked={s.independenceRule}
          confirmTitle={(on) => (on ? 'Require an independent reviewer?' : 'Stop requiring an independent reviewer?')}
          confirmText={(on) => (
            <Text as="p">
              {on
                ? 'From now on, the author of a change cannot confirm the links that change put in question. Someone else must.'
                : 'The author of a change will be able to confirm the links that change put in question. Use this when you test alone. The setting change is recorded in the audit log.'}
            </Text>
          )}
          onConfirm={(on) => save({ ...s, independenceRule: on })}
        />
        <ConfirmToggle
          label="Post a change impact record on the changed issue"
          description="After each semantic change, Tracewright adds a comment that says what changed, what became suspect and the plan."
          checked={s.postImpactRecord}
          confirmTitle={(on) => (on ? 'Post change impact records?' : 'Stop posting change impact records?')}
          confirmText={(on) => (
            <Text as="p">
              {on
                ? 'Tracewright will add a comment to an issue after each semantic change to it.'
                : 'Tracewright will stop adding change impact comments. Changes, cones and plans are still recorded here.'}
            </Text>
          )}
          onConfirm={(on) => save({ ...s, postImpactRecord: on })}
        />
      </Stack>
      <Stack space="space.100">
        <SubHeading>Re-index a project</SubHeading>
        <Text size="small" color="color.text.subtle">
          Reads every issue and link in the project again and recomputes proof. Use it when numbers look wrong.
        </Text>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <ProjectPicker label="Project to re-index" value={key} onChange={setProject} />
          <Button onClick={() => setConfirming(true)} isDisabled={!key}>
            Re-index project
          </Button>
        </Inline>
        {queued ? (
          <SectionMessage appearance="success">
            <Text as="p">{`Re-index of ${queued} queued. Numbers update within a few minutes.`}</Text>
          </SectionMessage>
        ) : null}
      </Stack>
      {confirming ? (
        <ConfirmModal
          title={`Re-index ${key}?`}
          confirmLabel="Re-index project"
          onClose={() => setConfirming(false)}
          onConfirm={async () => {
            const r = await call('reindexProject', { projectKey: key });
            if (!r.ok) return r.error;
            setQueued(key);
            setConfirming(false);
            return null;
          }}
        >
          <Text as="p">
            {`Tracewright will read every issue and link in ${key} again and recompute every link state. Evidence and the audit log are kept. Large projects take a few minutes.`}
          </Text>
        </ConfirmModal>
      ) : null}
    </Card>
  );
}

// ---- Card 4: Teamwork Graph ---------------------------------------------------------------

const READ_LOOK: Record<TwgStatus, { text: string; appearance: 'success' | 'default' | 'moved' }> = {
  ok: { text: 'Available', appearance: 'success' },
  empty: { text: 'No team linked', appearance: 'default' },
  unavailable: { text: 'Unavailable', appearance: 'moved' },
  skipped: { text: 'Turned off', appearance: 'default' },
};

function GraphCard({ setup, save }: { setup: SetupView; save: (s: Settings) => Promise<ApiError | null> }) {
  const { read, connection, published } = setup.graph;
  const s = setup.settings;
  const projects = [...new Set([setup.seed?.projectKey, ...s.graphPublishProjects].filter((p): p is string => !!p))];
  return (
    <Card title="Teamwork Graph" need="optional">
      <Text as="p">Everything else works without it.</Text>
      <Stack space="space.100">
        <SubHeading>Reading: reviewers from teams</SubHeading>
        {read ? (
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Lozenge appearance={READ_LOOK[read.status].appearance}>{READ_LOOK[read.status].text}</Lozenge>
            <Text>
              {read.status === 'ok'
                ? `Team ${read.teams.map((t) => t.name).join(', ')}, ${read.members.length} members`
                : (read.reason ?? (read.status === 'skipped' ? 'Graph reads are turned off for this installation.' : 'No result.'))}
            </Text>
            <Text size="small" color="color.text.subtle">
              <RelTime iso={read.fetchedAt} prefix="Checked " />
            </Text>
          </Inline>
        ) : (
          <Text color="color.text.subtle">Not checked yet. It is checked when someone opens the Plan tab of a project.</Text>
        )}
      </Stack>
      <Stack space="space.100">
        <SubHeading>Writing: evidence as documents</SubHeading>
        <Inline space="space.100" alignBlock="center">
          <Lozenge appearance={connection.connected ? 'success' : 'default'}>
            {connection.connected ? 'Connected' : 'Not connected'}
          </Lozenge>
          {connection.connected && connection.connectedAt ? (
            <Text size="small" color="color.text.subtle">
              <RelTime iso={connection.connectedAt} prefix="Connected " />
            </Text>
          ) : null}
        </Inline>
        {connection.connected ? (
          <Inline space="space.200" shouldWrap>
            <Text>{`Accepted ${published.accepted}`}</Text>
            <Text>{`Rejected ${published.rejected}`}</Text>
            <Text>{`Pending ${published.pending}`}</Text>
            {published.lastSyncAt ? (
              <Text color="color.text.subtle">
                <RelTime iso={published.lastSyncAt} prefix="Last sync " />
              </Text>
            ) : null}
          </Inline>
        ) : (
          <ol className="tw-steps">
            <li>Open Atlassian Administration (admin.atlassian.com).</li>
            <li>Go to Apps → Sites → your site → Connected apps → Connections.</li>
            <li>Choose “Tracewright Evidence” and Connect.</li>
          </ol>
        )}
      </Stack>
      <Stack space="space.150">
        <SectionMessage appearance="warning">
          <Text as="p">
            Published evidence is visible to everyone in your Atlassian workspace. Only test keys, results and links are
            published, never requirement text.
          </Text>
        </SectionMessage>
        {projects.length === 0 ? (
          <Text color="color.text.subtle">Load the demo or re-index a project to choose it here.</Text>
        ) : (
          projects.map((p) => (
            <ConfirmToggle
              key={p}
              label="Publish evidence to Teamwork Graph"
              description={`Project ${p}`}
              checked={s.graphPublishProjects.includes(p)}
              confirmTitle={(on) => (on ? `Publish evidence from ${p}?` : `Stop publishing evidence from ${p}?`)}
              confirmText={(on) => (
                <Text as="p">
                  {on
                    ? `New verification runs in ${p} will be published to Teamwork Graph, where everyone in your Atlassian workspace can see them. Only test keys, results and links are published, never requirement text.`
                    : `New runs in ${p} will not be published. Documents already published stay until the connection is removed.`}
                </Text>
              )}
              onConfirm={(on) =>
                save({
                  ...s,
                  graphPublishProjects: on ? [...s.graphPublishProjects, p] : s.graphPublishProjects.filter((x) => x !== p),
                })
              }
            />
          ))
        )}
      </Stack>
    </Card>
  );
}

// ---- Card 5: health -----------------------------------------------------------------------

function HealthCard({ setup }: { setup: SetupView }) {
  return (
    <Card title="Health" need="optional">
      <dl className="tw-dl">
        <dt>Schema version</dt>
        <dd>{setup.schemaVersion === null ? 'Not created yet. Setup is still running.' : String(setup.schemaVersion)}</dd>
        <dt>Last recompute</dt>
        <dd>{setup.health.lastRecomputeAt ? <RelTime iso={setup.health.lastRecomputeAt} /> : 'Nothing recomputed yet'}</dd>
        <dt>App version</dt>
        <dd>{setup.health.appVersion}</dd>
      </dl>
    </Card>
  );
}
