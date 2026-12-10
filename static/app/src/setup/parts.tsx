// Status: generated, not run
// Pieces shared by the setup cards.
import { useId, useState, type ReactNode } from 'react';
import Heading from '@atlaskit/heading';
import { Inline, Stack, Text, xcss } from '@atlaskit/primitives';
import Toggle from '@atlaskit/toggle';
import type { ApiError } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';

export const keyFieldStyle = xcss({ width: '160px' });

/** A toggle that asks before it changes anything. */
export function ConfirmToggle({
  label,
  description,
  checked,
  confirmTitle,
  confirmText,
  onConfirm,
}: {
  label: string;
  description?: ReactNode;
  checked: boolean;
  confirmTitle: (next: boolean) => string;
  confirmText: (next: boolean) => ReactNode;
  onConfirm: (next: boolean) => Promise<ApiError | null>;
}) {
  const [asking, setAsking] = useState<boolean | null>(null);
  const id = useId();
  return (
    <Inline space="space.100" alignBlock="start">
      <Toggle id={id} isChecked={checked} onChange={() => setAsking(!checked)} />
      <Stack space="space.025">
        <label htmlFor={id}>
          <Text weight="medium">{label}</Text>
        </label>
        {description ? (
          <Text size="small" color="color.text.subtle">
            {description}
          </Text>
        ) : null}
      </Stack>
      {asking !== null ? (
        <ConfirmModal
          title={confirmTitle(asking)}
          confirmLabel={asking ? 'Turn on' : 'Turn off'}
          appearance={asking ? 'primary' : 'warning'}
          onClose={() => setAsking(null)}
          onConfirm={async () => {
            const err = await onConfirm(asking);
            if (!err) setAsking(null);
            return err;
          }}
        >
          {confirmText(asking)}
        </ConfirmModal>
      ) : null}
    </Inline>
  );
}

export function SubHeading({ children }: { children: string }) {
  return (
    <Heading size="xsmall" as="h3">
      {children}
    </Heading>
  );
}

