// Status: run locally
// S2 Changes tab: every classified change, escalation of editorial ones, and the cone per change.
import { useState } from 'react';
import Button from '@atlaskit/button/new';
import DynamicTable from '@atlaskit/dynamic-table';
import EmptyState from '@atlaskit/empty-state';
import Modal, { ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition } from '@atlaskit/modal-dialog';
import { Inline, Stack, Text } from '@atlaskit/primitives';
import type { ChangeSummary } from '@shared/types';
import { ConeView, SCORE_HELP } from '../cone/ConeView';
import { EscalateModal } from '../components/EscalateModal';
import { ExportCsvButton } from '../components/ExportCsv';
import { ResolverView } from '../components/states';
import { ClassificationLozenge, InfoTip, IssueKey, RelTime, RiskLozenge, TermHelp } from '../components/ui';
import { changesCsv, csvFileName } from '../csv';
import { reasonsText } from '../format';
import { useResolver } from '../hooks';

// Local calendar day as a number, for "same day" in the reader's own time zone.
const day = (iso: string) => {
  const d = new Date(iso);
  return d.getFullYear() * 10_000 + d.getMonth() * 100 + d.getDate();
};
const RANK = { high: 0, low: 1 } as const;
const rank = (c: ChangeSummary) => (c.risk ? RANK[c.risk] : 2);

/** Newest day first; within a day high risk, then words changed, then editorial, each newest first. */
export const byDayThenRisk = (list: ChangeSummary[]) =>
  [...list].sort((a, b) => day(b.at) - day(a.at) || rank(a) - rank(b) || Date.parse(b.at) - Date.parse(a.at));

export function ChangesTab({ projectKey, fixVersion }: { projectKey: string; fixVersion?: string }) {
  const r = useResolver('listChanges', { projectKey, fixVersion, limit: 50 });
  const [escalating, setEscalating] = useState<ChangeSummary | null>(null);
  const [viewing, setViewing] = useState<ChangeSummary | null>(null);
  return (
    <ResolverView state={r.state} onRetry={r.reload}>
      {(loaded) => {
        const list = byDayThenRisk(loaded);
        return list.length === 0 ? (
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
                  { key: 'when', content: 'When', width: 10 },
                  { key: 'item', content: 'Item', width: 8 },
                  {
                    key: 'class',
                    content: (
                      <Inline space="space.050" alignBlock="center" as="span">
                        Classification
                        <TermHelp terms={['semantic', 'editorial']} />
                      </Inline>
                    ),
                    width: 11,
                  },
                  {
                    key: 'risk',
                    content: (
                      <Inline space="space.050" alignBlock="center" as="span">
                        Risk
                        <TermHelp terms={['highRisk', 'lowRisk']} />
                      </Inline>
                    ),
                    width: 12,
                  },
                  { key: 'what', content: 'What changed', width: 18 },
                  {
                    key: 'score',
                    content: (
                      <Inline space="space.050" alignBlock="center" as="span">
                        Impact score
                        <InfoTip content={SCORE_HELP} label={`Impact score: ${SCORE_HELP}`} />
                      </Inline>
                    ),
                    width: 9,
                  },
                  {
                    key: 'suspect',
                    content: (
                      <Inline space="space.050" alignBlock="center" as="span">
                        Suspect links
                        <TermHelp terms={['suspect']} />
                      </Inline>
                    ),
                    width: 8,
                  },
                  { key: 'author', content: 'Author', width: 10 },
                  { key: 'action', content: <span className="tw-visually-hidden">Action</span>, width: 14 },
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
                    { key: 'risk', content: c.risk ? <RiskLozenge risk={c.risk} /> : '—' },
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
        );
      }}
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
