// Status: run locally
// The project page before any trace item exists: one clear next step, and the re-index route.
import { useState } from 'react';
import Button from '@atlaskit/button/new';
import EmptyState from '@atlaskit/empty-state';
import SectionMessage from '@atlaskit/section-message';
import { Stack, Text } from '@atlaskit/primitives';
import { call, openSetupPage } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';
import { SetupLink } from '../setup/SetupLink';

export function FirstRun({ projectKey }: { projectKey: string }) {
  const [confirming, setConfirming] = useState(false);
  const [queued, setQueued] = useState(false);
  return (
    <Stack space="space.200">
      <EmptyState
        header="No trace items yet"
        headingLevel={2}
        description={`Load the VX-200 ventilator demo to see Tracewright work, or re-index ${projectKey} if its issues already carry Tracewright labels.`}
        primaryAction={
          <Button appearance="primary" onClick={openSetupPage}>
            Load VX-200 demo
          </Button>
        }
        secondaryAction={<Button onClick={() => setConfirming(true)}>Re-index project</Button>}
        tertiaryAction={<SetupLink />}
      />
      {queued ? (
        <SectionMessage appearance="success">
          <Text as="p">{`Re-index of ${projectKey} queued. Numbers update within a few minutes.`}</Text>
        </SectionMessage>
      ) : null}
      {confirming ? (
        <ConfirmModal
          title={`Re-index ${projectKey}?`}
          confirmLabel="Re-index project"
          onClose={() => setConfirming(false)}
          onConfirm={async () => {
            const r = await call('reindexProject', { projectKey });
            if (!r.ok) return r.error;
            setQueued(true);
            setConfirming(false);
            return null;
          }}
        >
          <Text as="p">
            {`Tracewright will read every issue and link in ${projectKey} again and recompute every link state. Evidence and the audit log are kept. Large projects take a few minutes.`}
          </Text>
        </ConfirmModal>
      ) : null}
    </Stack>
  );
}
