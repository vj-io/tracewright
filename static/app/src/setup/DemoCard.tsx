// Status: generated, not run
// Setup card 1: load the fictional VX-200 demo into a new or an existing project.
import { useState } from 'react';
import Button from '@atlaskit/button/new';
import DynamicTable from '@atlaskit/dynamic-table';
import { Box, Inline, Stack, Text } from '@atlaskit/primitives';
import ProgressBar from '@atlaskit/progress-bar';
import SectionMessage, { SectionMessageAction } from '@atlaskit/section-message';
import Textfield from '@atlaskit/textfield';
import type { SetupView } from '@shared/types';
import { call, openReleasePage } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';
import { Card, IssueKey, RelTime } from '../components/ui';
import { keyFieldStyle } from './parts';

const DEMO_KEY = 'VENT';
const GROUPS: { letter: string; title: string }[] = [
  { letter: 'H', title: 'Hazards' },
  { letter: 'C', title: 'Risk controls' },
  { letter: 'R', title: 'Requirements' },
  { letter: 'T', title: 'Tests' },
];
const KEY_PATTERN = /^[A-Z][A-Z0-9_]{1,9}$/;

export function DemoCard({ setup, onChanged }: { setup: SetupView; onChanged: () => void }) {
  const [choosing, setChoosing] = useState(false);
  const [mode, setMode] = useState<'new' | 'existing' | null>(null);
  const [existing, setExisting] = useState('');
  const job = setup.seedJob;
  const seed = setup.seed;
  const running = job?.state === 'running';
  const key = existing.trim().toUpperCase();

  return (
    <Card title="Demo data" step={1}>
      <Text as="p">
        The VX-200 demo is a small, fictional ventilator software project: 3 hazards, 4 risk controls, 7 requirements and 9
        tests, linked to each other, with a passing bench run on every test.
      </Text>

      {running && job ? (
        <Stack space="space.100">
          <ProgressBar value={job.total ? job.done / job.total : 0} ariaLabel="Demo loading progress" />
          <Text>{`Creating ${job.done} of ${job.total}`}</Text>
        </Stack>
      ) : null}

      {job?.state === 'failed' ? (
        <SectionMessage
          appearance="error"
          title="The demo did not load"
          actions={[
            <SectionMessageAction key="again" onClick={() => setMode('new')}>
              Try again
            </SectionMessageAction>,
            <SectionMessageAction key="existing" onClick={() => setChoosing(true)}>
              Use an existing project
            </SectionMessageAction>,
          ]}
        >
          <Text as="p">{job.error ?? 'The seeder stopped before it finished.'}</Text>
          <Text as="p" size="small" color="color.text.subtle">
            If your site does not allow creating projects, load the demo into a software project you already have.
          </Text>
        </SectionMessage>
      ) : null}

      {seed && !running ? (
        <Stack space="space.150">
          <SectionMessage appearance="success">
            <Text as="p">
              {`${seed.projectKey}: ${seed.issueCount} issues created `}
              <RelTime iso={seed.createdAt} />.
            </Text>
          </SectionMessage>
          <KeyMap keyMap={seed.keyMap} />
          <Box>
            <Button appearance="primary" onClick={() => openReleasePage(seed.projectKey)}>
              {`Open ${seed.projectKey}`}
            </Button>
          </Box>
        </Stack>
      ) : null}

      {!seed && !running ? (
        <Stack space="space.150">
          <Inline space="space.100" shouldWrap>
            <Button appearance="primary" onClick={() => setChoosing(true)} isSelected={choosing}>
              Load VX-200 demo
            </Button>
          </Inline>
          {choosing ? (
            <Stack space="space.150">
              <Inline space="space.100" alignBlock="center" shouldWrap>
                <Button onClick={() => setMode('new')}>{`Create project ${DEMO_KEY}`}</Button>
                <Text color="color.text.subtle">or</Text>
                <Box xcss={keyFieldStyle}>
                  <Textfield
                    aria-label="Existing project key"
                    placeholder="Project key"
                    value={existing}
                    onChange={(e) => setExisting(e.currentTarget.value)}
                  />
                </Box>
                <Button onClick={() => setMode('existing')} isDisabled={!KEY_PATTERN.test(key)}>
                  Use an existing project
                </Button>
              </Inline>
              <Text size="small" color="color.text.subtle">
                Creating a project needs permission to create projects on this site. Any software project works as an
                existing project; the card then shows which issue keys stand for R1, T1 and so on.
              </Text>
            </Stack>
          ) : null}
        </Stack>
      ) : null}

      {mode ? (
        <ConfirmModal
          title={mode === 'new' ? `Create project ${DEMO_KEY}` : `Load the demo into ${key}`}
          confirmLabel={mode === 'new' ? `Create project ${DEMO_KEY}` : `Load into ${key}`}
          onClose={() => setMode(null)}
          onConfirm={async () => {
            const r = await call('seedDemo', mode === 'new' ? { mode } : { mode, projectKey: key });
            if (!r.ok) return r.error;
            setMode(null);
            setChoosing(false);
            onChanged();
            return null;
          }}
        >
          <Text as="p">
            {mode === 'new'
              ? `Tracewright will create the project ${DEMO_KEY} with 23 fictional issues (3 hazards, 4 risk controls, 7 requirements and 9 tests), their 23 links, the fix version 2.4.0 and one passing bench run per test. This takes about a minute.`
              : `Tracewright will add 23 fictional issues, their 23 links and one passing bench run per test to ${key}. Issues already in ${key} are not changed.`}
          </Text>
          <Text as="p" size="small" color="color.text.subtle">
            All demo data is fictional. To remove it later, delete the project.
          </Text>
        </ConfirmModal>
      ) : null}
    </Card>
  );
}

/** Which issue key stands for R1, T8 and so on, grouped by kind. */
function KeyMap({ keyMap }: { keyMap: Record<string, string> }) {
  const refs = Object.keys(keyMap).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return (
    <DynamicTable
      caption={<Text size="small" color="color.text.subtle">Demo references and their issue keys</Text>}
      head={{
        cells: [
          { key: 'kind', content: 'Kind', width: 20 },
          { key: 'refs', content: 'Reference → issue', width: 80 },
        ],
      }}
      rows={GROUPS.map((g) => ({
        key: g.letter,
        cells: [
          { key: 'kind', content: g.title },
          {
            key: 'refs',
            content: (
              <Inline space="space.200" rowSpace="space.050" shouldWrap>
                {refs
                  .filter((r) => r.startsWith(g.letter))
                  .map((r) => (
                    <span key={r} className="tw-ref">
                      <code>{r}</code> <IssueKey issueKey={keyMap[r]} />
                    </span>
                  ))}
              </Inline>
            ),
          },
        ],
      }))}
    />
  );
}
