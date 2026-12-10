// Status: run locally
// Every write goes through this modal: it says what will happen, then runs the write.
import { useState, type ReactNode } from 'react';
import Button from '@atlaskit/button/new';
import Modal, { ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition } from '@atlaskit/modal-dialog';
import { Stack } from '@atlaskit/primitives';
import type { ApiError } from '../api';
import { ErrorState } from './states';

export type ConfirmProps = {
  title: string;
  confirmLabel: string;
  children: ReactNode;
  onClose: () => void;
  /** Runs the write. Return an error to show it in the modal, or null when done. */
  onConfirm: () => Promise<ApiError | null>;
  canConfirm?: boolean;
  appearance?: 'primary' | 'warning' | 'danger';
  width?: 'small' | 'medium' | 'large';
};

export function ConfirmModal({
  title,
  confirmLabel,
  children,
  onClose,
  onConfirm,
  canConfirm = true,
  appearance = 'primary',
  width = 'medium',
}: ConfirmProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    const err = await onConfirm();
    setBusy(false);
    if (err) setError(err);
  }

  return (
    <ModalTransition>
      <Modal onClose={busy ? undefined : onClose} width={width}>
        <ModalHeader hasCloseButton>
          <ModalTitle appearance={appearance === 'primary' ? undefined : appearance}>{title}</ModalTitle>
        </ModalHeader>
        <ModalBody>
          <Stack space="space.200">
            {children}
            {error ? <ErrorState error={error} /> : null}
          </Stack>
        </ModalBody>
        <ModalFooter>
          <Button appearance="subtle" onClick={onClose} isDisabled={busy}>
            Cancel
          </Button>
          <Button
            appearance={appearance}
            onClick={() => void confirm()}
            isLoading={busy}
            isDisabled={!canConfirm}
          >
            {confirmLabel}
          </Button>
        </ModalFooter>
      </Modal>
    </ModalTransition>
  );
}
