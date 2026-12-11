// Status: run locally
// Setup card 3: the evidence bench: ingest URL, token rotation, sample call, simulated runs.
import { useId, useState } from 'react';
import Button from '@atlaskit/button/new';
import { Label } from '@atlaskit/form';
import Lozenge from '@atlaskit/lozenge';
import Modal, { ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition } from '@atlaskit/modal-dialog';
import { Box, Inline, Stack, Text } from '@atlaskit/primitives';
import { RadioGroup } from '@atlaskit/radio';
import SectionMessage from '@atlaskit/section-message';
import Select from '@atlaskit/select';
import Textfield from '@atlaskit/textfield';
import type { SetupView } from '@shared/types';
import { call } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';
import { Card, CodeBlock } from '../components/ui';
import { SubHeading, keyFieldStyle } from './parts';

type Option = { label: string; value: string };

export function sampleCurl(url: string, testKey: string, nowIso: string): string {
  const body = {
    runs: [{ externalRunId: 'bench-0001', testKey, result: 'pass', runAt: nowIso, summary: 'Apnoea alarm raised at 28.4 s (limit 30 s)' }],
  };
  return [
    `curl -X POST '${url}' \\`,
    `  -H 'Content-Type: application/json' \\`,
    `  -H 'X-Tracewright-Token: <your token>' \\`,
    `  -d '${JSON.stringify(body)}'`,
  ].join('\n');
}

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false; // clipboard can be blocked inside the Jira iframe; the text stays selectable
  }
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState<boolean | null>(null);
  return (
    <Button spacing="compact" onClick={() => void copy(text).then(setDone)}>
      {done === null ? label : done ? 'Copied' : 'Select and copy it by hand'}
    </Button>
  );
}

export function BenchCard({ setup }: { setup: SetupView }) {
  const tests: Option[] = Object.entries(setup.seed?.keyMap ?? {})
    .filter(([ref]) => ref.startsWith('T'))
    .sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
    .map(([ref, key]) => ({ label: `${key} (${ref})`, value: key }));
  const [rotating, setRotating] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [test, setTest] = useState<Option | null>(null);
  const [typedTest, setTypedTest] = useState('');
  const [result, setResult] = useState<'pass' | 'fail'>('pass');
  const [tested, setTested] = useState<'current' | 'written'>('current');
  const [summary, setSummary] = useState('');
  const [posting, setPosting] = useState(false);
  const [posted, setPosted] = useState<string | null>(null);
  const summaryId = useId();
  const testKey = (test?.value ?? typedTest.trim().toUpperCase()) || '';
  const curl = sampleCurl(setup.bench.url, tests[0]?.value ?? 'VENT-15', new Date().toISOString().replace(/\.\d+Z$/, 'Z'));

  return (
    <Card title="Evidence bench" need="optional">
      <Text as="p">
        A test bench posts verification runs to this URL. Passing runs for the current revision prove links again
        without anyone clearing a flag.
      </Text>
      <Stack space="space.100">
        <SubHeading>Ingest URL</SubHeading>
        <CodeBlock label="Ingest URL">{setup.bench.url}</CodeBlock>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <CopyButton text={setup.bench.url} label="Copy URL" />
          <Lozenge appearance={setup.bench.tokenSet ? 'success' : 'default'}>
            {setup.bench.tokenSet ? 'Token set' : 'No token yet'}
          </Lozenge>
          <Button spacing="compact" onClick={() => setRotating(true)}>
            Rotate token
          </Button>
        </Inline>
      </Stack>
      <Stack space="space.100">
        <SubHeading>Sample call</SubHeading>
        <CodeBlock label="Sample curl command">{curl}</CodeBlock>
        <Box>
          <CopyButton text={curl} label="Copy command" />
        </Box>
        <Text size="small" color="color.text.subtle">
          {`To tie a run to the text it tested, add "covers": {"${setup.seed?.keyMap.R1 ?? 'VENT-8'}": 2} with the key of each item and the revision the run tested, as the item's issue panel shows it. A run for an older revision does not prove the link. Without covers, a run counts for the text its test was written for, so a re-run of a test nobody updated after a change does not prove the new revision.`}
        </Text>
      </Stack>

      <Stack space="space.150">
        <SubHeading>Simulate bench run</SubHeading>
        <Text size="small" color="color.text.subtle">
          For the demo project only. Every screen marks the run as simulated. Choose what the bench tested: the current text (it names the revisions, so the run can prove a changed item), or the text the test was written for (it names none, so a re-run of a test nobody updated does not prove a changed item).
        </Text>
        <Inline space="space.300" alignBlock="start" shouldWrap rowSpace="space.150">
          <Stack space="space.050">
            <Label htmlFor="tw-sim-test">Test</Label>
            {tests.length ? (
              <Box xcss={keyFieldStyle}>
                <Select<Option> inputId="tw-sim-test" options={tests} value={test} onChange={setTest} placeholder="Choose a test" />
              </Box>
            ) : (
              <Box xcss={keyFieldStyle}>
                <Textfield id="tw-sim-test" placeholder="Test key" value={typedTest} onChange={(e) => setTypedTest(e.currentTarget.value)} />
              </Box>
            )}
          </Stack>
          <Stack space="space.050">
            <Text weight="medium" size="small" id="tw-sim-result-label">
              Result
            </Text>
            <RadioGroup
              aria-labelledby="tw-sim-result-label"
              options={[
                { name: 'tw-result', value: 'pass', label: 'Pass' },
                { name: 'tw-result', value: 'fail', label: 'Fail' },
              ]}
              value={result}
              onChange={(e) => setResult(e.currentTarget.value as 'pass' | 'fail')}
            />
          </Stack>
          <Stack space="space.050">
            <Text weight="medium" size="small" id="tw-sim-tested-label">
              What the bench tested
            </Text>
            <RadioGroup
              aria-labelledby="tw-sim-tested-label"
              options={[
                { name: 'tw-tested', value: 'current', label: 'Current text' },
                { name: 'tw-tested', value: 'written', label: 'Text the test was written for' },
              ]}
              value={tested}
              onChange={(e) => setTested(e.currentTarget.value as 'current' | 'written')}
            />
          </Stack>
          <Stack space="space.050" grow="fill">
            <Label htmlFor={summaryId}>Summary (optional)</Label>
            <Textfield id={summaryId} value={summary} onChange={(e) => setSummary(e.currentTarget.value)} maxLength={1000} />
          </Stack>
        </Inline>
        <Box>
          <Button appearance="primary" onClick={() => setPosting(true)} isDisabled={!testKey}>
            Post run
          </Button>
        </Box>
        {posted ? (
          <SectionMessage appearance="success">
            <Text as="p">{posted}</Text>
          </SectionMessage>
        ) : null}
      </Stack>

      {rotating ? (
        <ConfirmModal
          title="Rotate the bench token?"
          confirmLabel="Rotate token"
          appearance="warning"
          onClose={() => setRotating(false)}
          onConfirm={async () => {
            const r = await call('rotateBenchToken', {});
            if (!r.ok) return r.error;
            setRotating(false);
            setToken(r.data.token);
            return null;
          }}
        >
          <Text as="p">
            Tracewright will create a new token. The current token stops working at once, so update your bench
            afterwards. The new token is shown once.
          </Text>
        </ConfirmModal>
      ) : null}
      {token ? <TokenModal token={token} onClose={() => setToken(null)} /> : null}
      {posting ? (
        <ConfirmModal
          title="Post run"
          confirmLabel="Post run"
          onClose={() => setPosting(false)}
          onConfirm={async () => {
            const r = await call('simulateBenchRun', { testKey, result, tested, summary: summary.trim() || undefined });
            if (!r.ok) return r.error;
            setPosting(false);
            setPosted(`Run recorded for ${testKey} (${result === 'pass' ? 'Pass' : 'Fail'}), evidence ${r.data.evidenceId}. Links update within about 20 seconds.`);
            return null;
          }}
        >
          <Text as="p">
            {`Tracewright will record a ${result === 'pass' ? 'passing' : 'failing'} simulated run for ${testKey} ${
              tested === 'current' ? 'against the current revisions' : `against the text ${testKey} was written for, naming no revision`
            } and recompute every link that ${testKey} verifies.`}
          </Text>
        </ConfirmModal>
      ) : null}
    </Card>
  );
}

function TokenModal({ token, onClose }: { token: string; onClose: () => void }) {
  return (
    <ModalTransition>
      <Modal onClose={onClose} width="medium">
        <ModalHeader hasCloseButton>
          <ModalTitle>New bench token</ModalTitle>
        </ModalHeader>
        <ModalBody>
          <Stack space="space.150">
            <Text as="p">Copy the token now. Tracewright keeps only a hash of it and cannot show it again.</Text>
            <CodeBlock label="Bench token">{token}</CodeBlock>
            <Box>
              <CopyButton text={token} label="Copy token" />
            </Box>
          </Stack>
        </ModalBody>
        <ModalFooter>
          <Button appearance="primary" onClick={onClose}>
            Done
          </Button>
        </ModalFooter>
      </Modal>
    </ModalTransition>
  );
}
