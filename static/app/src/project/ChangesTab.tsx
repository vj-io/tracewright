// Status: run locally
// S2 Changes tab: every classified change, escalation of editorial ones, and the cone per change.
import { useState } from 'react';
import Button from '@atlaskit/button/new';
import DynamicTable from '@atlaskit/dynamic-table';
import EmptyState from '@atlaskit/empty-state';
import Modal, { ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition } from '@atlaskit/modal-dialog';
import { Inline, Stack, Text } from '@atlaskit/primitives';
import type { ChangeSummary } from '@shared/types';
import { ConeView } from '../cone/ConeView';
import { EscalateModal } from '../components/EscalateModal';
import { ExportCsvButton } from '../components/ExportCsv';
import { ResolverView } from '../components/states';
import { ClassificationLozenge, IssueKey, RelTime, TermHelp } from '../components/ui';
import { changesCsv, csvFileName } from '../csv';
import { reasonsText } from '../format';
import { useResolver } from '../hooks';

export function ChangesTab({ projectKey, fixVersion }: { projectKey: string; fixVersion?: string }) {
  const r = useResolver('listChanges', { projectKey, fixVersion, limit: 50 });
  const [escalating, setEscalating] = useState<ChangeSummary | null>(null);
  const [viewing, setViewing] = useState<ChangeSummary | null>(null);
  return (
    <ResolverView state={r.state} onRetry={r.reload}>
      {(list) =>
        list.length === 0 ? (
          <EmptyState
            header="No changes recorded yet"
            headingLevel={2}
            description="Edit a requirement, hazard, control or test. Each change appears here with its classification and what it reaches."
          />
        ) : (
          <Stack space="space.150">
            <Inline alignInline="end">
              <ExportCsvButton
                what="changes"
                load={async () => ({ ok: true, data: { filename: csvFileName(projectKey, 'changes'), csv: changesCsv(list) } })}
              />
            </Inline>
            <DynamicTable
              head={{
                cells: [
                  { key: 'when', content: 'When', width: 11 },
                  { key: 'item', content: 'Item', width: 9 },
                  {
                    key: 'class',
                    content: (
                      <Inline space="space.050" alignBlock="center" as="span">
                        Classification
                        <TermHelp terms={['semantic', 'editorial']} />
                      </Inline>
                    ),
                    width: 12,
                  },
                  { key: 'what', content: 'What changed', width: 22 },
                  { key: 'score', content: 'Impact score', width: 9 },
                  {
                    key: 'suspect',
                    content: (
                      <Inline space="space.050" alignBlock="center" as="span">
                        Suspect links
                        <TermHelp terms={['suspect']} />
                      </Inline>
                    ),
                    width: 9,
                  },
                  { key: 'author', content: 'Author', width: 12 },
                  { key: 'action', content: <span className="tw-visually-hidden">Action</span>, width: 16 },
                ],
              }}
              rows={list.map((c) => {
                const semantic = c.classification === 'semantic';
                return {
                  key: c.changeId,
                  onClick: semantic && c.impact ? () => setViewing(c) : undefined,
                  cells: [
                    { key: 'when', content: <RelTime iso={c.at} /> },
                    { key: 'item', content: <IssueKey issueKey={c.issueKey} /> },
                    {
                      key: 'class',
                      content: (
                        <Stack space="space.050">
                          <ClassificationLozenge value={c.classification} />
                          {c.escalated ? (
                            <Text size="small" color="color.text.subtle">{`Escalated by ${c.escalated.by}`}</Text>
                          ) : null}
                        </Stack>
                      ),
                    },
                    { key: 'what', content: reasonsText(c.reasons) },
                    { key: 'score', content: c.impact ? c.impact.score.toFixed(1) : '—' },
                    { key: 'suspect', content: String(c.impact?.suspectLinks ?? 0) },
                    { key: 'author', content: c.actor ?? 'Unknown' },
                    {
                      key: 'action',
                      content: semantic ? (
                        c.impact ? (
                          <Button
                            spacing="compact"
                            onClick={(e) => {
                              e.stopPropagation();
                              setViewing(c);
                            }}
                          >
                            View impact
                          </Button>
                        ) : null
                      ) : (
                        <Button
                          spacing="compact"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEscalating(c);
                          }}
                        >
                          Escalate to semantic
                        </Button>
                      ),
                    },
                  ],
                };
              })}
            />
            {escalating ? <EscalateModal change={escalating} onClose={() => setEscalating(null)} onDone={r.refresh} /> : null}
            {viewing ? <ConeModal change={viewing} onClose={() => setViewing(null)} /> : null}
          </Stack>
        )
      }
    </ResolverView>
  );
}

function ConeModal({ change, onClose }: { change: ChangeSummary; onClose: () => void }) {
  const r = useResolver('getCone', { changeId: change.changeId });
  return (
    <ModalTransition>
      <Modal onClose={onClose} width="x-large">
        <ModalHeader hasCloseButton>
          <ModalTitle>{`Impact of the change to ${change.issueKey}`}</ModalTitle>
        </ModalHeader>
        <ModalBody>
          <Stack space="space.200">
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <ClassificationLozenge value={change.classification} />
              <Text>{reasonsText(change.reasons)}</Text>
              <Text color="color.text.subtle">
                {`Revision ${change.fromRevision} → ${change.toRevision}`}
                {change.actor ? ` by ${change.actor}` : ''}, <RelTime iso={change.at} />
              </Text>
            </Inline>
            <ResolverView state={r.state} onRetry={r.reload}>
              {(cone) => (
                <ConeView cone={cone} heading="What this change reaches" caption="Link states now, not at the time of the change." />
              )}
            </ResolverView>
          </Stack>
        </ModalBody>
        <ModalFooter>
          <Button appearance="primary" onClick={onClose}>
            Close
          </Button>
        </ModalFooter>
      </Modal>
    </ModalTransition>
  );
}
