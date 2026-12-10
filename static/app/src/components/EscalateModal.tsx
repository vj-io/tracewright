// Status: run locally
// "Escalate to semantic": used from the panel's editorial notice and the Changes tab.
import { useId, useState } from 'react';
import { HelperMessage, Label } from '@atlaskit/form';
import { Stack, Text } from '@atlaskit/primitives';
import SectionMessage from '@atlaskit/section-message';
import TextArea from '@atlaskit/textarea';
import type { ChangeSummary } from '@shared/types';
import { call } from '../api';
import { ConfirmModal } from './ConfirmModal';

export const REASON_MIN = 10;
export const REASON_MAX = 500;

export function EscalateModal({
  change,
  onClose,
  onDone,
}: {
  change: ChangeSummary;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState('');
  const id = useId();
  const len = reason.trim().length;
  const valid = len >= REASON_MIN && len <= REASON_MAX;
  return (
    <ConfirmModal
      title="Escalate to semantic"
      confirmLabel="Escalate to semantic"
      appearance="warning"
      canConfirm={valid}
      onClose={onClose}
      onConfirm={async () => {
        const r = await call('escalateChange', { changeId: change.changeId, reason: reason.trim() });
        if (!r.ok) return r.error;
        onDone();
        onClose();
        return null;
      }}
    >
      <Text as="p">
        {`Tracewright will treat this change to ${change.issueKey} as semantic. Its revision goes up by one, and every link that touches it becomes suspect until new evidence proves it again.`}
      </Text>
      <SectionMessage appearance="warning">
        <Text as="p" weight="medium">
          A semantic change cannot be turned back into an editorial one.
        </Text>
      </SectionMessage>
      <Stack space="space.050">
        <Label htmlFor={id}>Reason (required)</Label>
        <TextArea
          id={id}
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
          maxLength={REASON_MAX}
          minimumRows={3}
          isInvalid={reason.length > 0 && !valid}
          aria-describedby={`${id}-help`}
        />
        <HelperMessage>
          <span id={`${id}-help`}>{`${len} of ${REASON_MAX} characters. At least ${REASON_MIN}.`}</span>
        </HelperMessage>
      </Stack>
    </ConfirmModal>
  );
}
