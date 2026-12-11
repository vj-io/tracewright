// Status: run locally
// "Export CSV" for the project page. Jira's app frame may block a file download without a word,
// so every export also opens a dialog holding the CSV as text, with Copy.
import { useRef, useState } from 'react';
import Button from '@atlaskit/button/new';
import { Label } from '@atlaskit/form';
import Modal, { ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition } from '@atlaskit/modal-dialog';
import { Stack, Text } from '@atlaskit/primitives';
import TextArea from '@atlaskit/textarea';
import type { Envelope } from '@shared/types';
import type { ApiError } from '../api';
import { downloadCsv } from '../csv';
import { ErrorState } from './states';

export type CsvFile = { filename: string; csv: string };
type Outcome = { file: CsvFile } | { error: ApiError };

/** The button; `load` builds the file, from data in hand or after one resolver call. */
export function ExportCsvButton({ what, load }: { what: string; load: () => Promise<Envelope<CsvFile>> }) {
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  async function run() {
    setBusy(true);
    const res = await load();
    setBusy(false);
    if (!res.ok) return setOutcome({ error: res.error });
    downloadCsv(res.data.filename, res.data.csv);
    setOutcome({ file: res.data });
  }

  return (
    <>
      <Button onClick={() => void run()} isLoading={busy}>
        Export CSV
      </Button>
      {outcome ? (
        <ExportModal what={what} outcome={outcome} onRetry={() => void run()} onClose={() => setOutcome(null)} />
      ) : null}
    </>
  );
}

function ExportModal({ what, outcome, onRetry, onClose }: { what: string; outcome: Outcome; onRetry: () => void; onClose: () => void }) {
  const area = useRef<HTMLTextAreaElement>(null);
  const [copy, setCopy] = useState<'copied' | 'selected' | null>(null);
  const file = 'file' in outcome ? outcome.file : null;

  async function copyCsv() {
    if (!file) return;
    try {
      await navigator.clipboard.writeText(file.csv);
      setCopy('copied');
    } catch {
      // No clipboard access in this frame: select the text so the user can copy it by hand.
      area.current?.focus();
      area.current?.select();
      setCopy('selected');
    }
  }

  return (
    <ModalTransition>
      <Modal onClose={onClose} width="large">
        <ModalHeader hasCloseButton>
          <ModalTitle>{`Export ${what}`}</ModalTitle>
        </ModalHeader>
        <ModalBody>
          {file ? (
            <Stack space="space.150">
              <Text as="p">
                {`Tracewright asked your browser to download ${file.filename}. If no file arrived, copy the CSV below and paste it into a file or a spreadsheet.`}
              </Text>
              <Stack space="space.050">
                <Label htmlFor="tw-export-csv">CSV</Label>
                <TextArea
                  id="tw-export-csv"
                  ref={area}
                  value={file.csv}
                  isReadOnly
                  isMonospaced
                  wrap="off"
                  minimumRows={8}
                  maxHeight="40vh"
                  resize="vertical"
                />
              </Stack>
              <div role="status">
                {copy ? (
                  <Text size="small" color="color.text.subtle">
                    {copy === 'copied' ? 'Copied to the clipboard.' : 'Selected. Press Ctrl+C, or ⌘C on a Mac, to copy.'}
                  </Text>
                ) : null}
              </div>
            </Stack>
          ) : (
            <ErrorState error={(outcome as { error: ApiError }).error} onRetry={onRetry} />
          )}
        </ModalBody>
        <ModalFooter>
          {file ? (
            <>
              <Button onClick={() => downloadCsv(file.filename, file.csv)}>Download again</Button>
              <Button onClick={() => void copyCsv()}>Copy</Button>
            </>
          ) : null}
          <Button appearance="primary" onClick={onClose}>
            Close
          </Button>
        </ModalFooter>
      </Modal>
    </ModalTransition>
  );
}
