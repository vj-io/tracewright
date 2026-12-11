// Status: run locally
// S1: the issue panel (module tw-proof-panel).
import { Fragment, useEffect, useRef, useState } from 'react';
import { events } from '@forge/bridge';
import Button from '@atlaskit/button/new';
import { Label } from '@atlaskit/form';
import ErrorIcon from '@atlaskit/icon/core/status-error';
import Lozenge from '@atlaskit/lozenge';
import Modal, { ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition } from '@atlaskit/modal-dialog';
import { Box, Inline, Stack, Text } from '@atlaskit/primitives';
import SectionMessage, { SectionMessageAction } from '@atlaskit/section-message';
import Spinner from '@atlaskit/spinner';
import TextArea from '@atlaskit/textarea';
import { token } from '@atlaskit/tokens';
import type { ChangeSummary, Kind, LinkView, PanelView } from '@shared/types';
import { call, openReleasePage, openSetupPage } from '../api';
import { ConeView } from '../cone/ConeView';
import { ConfirmModal } from '../components/ConfirmModal';
import { EscalateModal } from '../components/EscalateModal';
import { ResolverView } from '../components/states';
import { ItemRef, KindLozenge, RelTime, RiskLozenge, SeverityText, SkeletonBar, StateLozenge, Term, TermHelp } from '../components/ui';
import { exactTime, hitGroups, plural, rewriteText, ruleWord } from '../format';
import { useNow, useResolver } from '../hooks';

export const POLL_MS = 5_000;
export const EDITORIAL_NOTICE_MS = 10 * 60_000;

/** The panel's data: re-read every 5 s while a recompute is pending, and whenever Jira says the
 *  issue changed. The issue sidebar status reads the same call. */
export function usePanel(issueKey: string) {
  const handle = useResolver('getPanel', { issueKey });
  const { state, refresh } = handle;
  const pending = state.status === 'ok' && state.data.pending;

  // While a recompute is pending the content stays visible and is re-read every 5 s.
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(refresh, POLL_MS);
    return () => clearInterval(t);
  }, [pending, refresh]);

  // Jira tells an issue panel when its issue was edited; re-read so "Recomputing" shows at once.
  useEffect(() => {
    let sub: { unsubscribe: () => void } | undefined;
    let live = true;
    events
      .on('JIRA_ISSUE_CHANGED', () => refresh())
      .then((s) => (live ? (sub = s) : s.unsubscribe()))
      .catch(() => undefined);
    return () => {
      live = false;
      sub?.unsubscribe();
    };
  }, [refresh]);
  return handle;
}

export function IssuePanel({ issueKey, projectKey }: { issueKey: string; projectKey: string }) {
  const { state, reload, refresh } = usePanel(issueKey);
  return (
    <Box padding="space.100">
      <ResolverView
        state={state}
        onRetry={reload}
        skeleton={<PanelSkeleton />}
        onError={(e) => (e.code === 'NOT_TRACE_ITEM' ? <NotTraceItem /> : null)}
      >
        {(data) => <PanelBody data={data} projectKey={projectKey} onChanged={refresh} />}
      </ResolverView>
    </Box>
  );
}

function PanelBody({ data, projectKey, onChanged }: { data: PanelView; projectKey: string; onChanged: () => void }) {
  const now = useNow();
  const coneRef = useRef<HTMLDivElement>(null);
  const suspect = data.links.filter((l) => l.state === 'suspect').length;
  const change = data.latestChange;
  const banner = change?.classification === 'semantic' && suspect > 0;
  const editorial = change?.classification === 'editorial' && now - Date.parse(change.at) < EDITORIAL_NOTICE_MS;
  const kind = data.item.redacted ? null : data.item.kind;

  return (
    <Stack space="space.200">
      <Inline space="space.150" alignBlock="center" shouldWrap rowSpace="space.075">
        {data.item.redacted ? null : (
          <>
            <KindLozenge kind={data.item.kind} />
            <Text>{`Revision ${data.item.revision}`}</Text>
            <SeverityText value={data.item.effSeverity} />
          </>
        )}
        <Text weight="medium">
          {`${data.proven} of ${plural(data.total, 'link')} `}
          <Term term="proven">proven</Term>
        </Text>
      </Inline>

      {data.pending ? (
        <Inline space="space.100" alignBlock="center">
          <Spinner size="small" label="Recomputing" />
          <Text>Recomputing after your edit…</Text>
        </Inline>
      ) : null}

      {banner && change ? (
        <ChangeBanner
          change={change}
          suspect={suspect}
          onViewImpact={() => {
            coneRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            coneRef.current?.focus({ preventScroll: true });
          }}
          onOpenPlan={() => openReleasePage(projectKey, 'plan')}
        />
      ) : null}
      {editorial && change ? <EditorialNotice change={change} onEscalated={onChanged} /> : null}

      {data.cone ? (
        <div ref={coneRef} tabIndex={-1} className="tw-anchor">
          <ConeView cone={data.cone} heading="What this change reaches" />
        </div>
      ) : null}

      {data.links.length === 0 ? <NoLinks kind={kind} /> : <LinksTable links={data.links} onChanged={onChanged} />}

      <Inline spread="space-between" alignBlock="center">
        <Text size="small" color="color.text.subtle">
          <RelTime iso={data.computedAt} prefix="Computed " />
        </Text>
        <Button appearance="subtle" spacing="compact" onClick={() => openReleasePage(projectKey)}>
          Open release view
        </Button>
      </Inline>
    </Stack>
  );
}

function Reasons({ change }: { change: ChangeSummary }) {
  return (
    <>
      {hitGroups(change.reasons).map((g, i) => (
        <Fragment key={i}>
          {i > 0 ? ', ' : ''}
          {g.words} {g.values ? <strong>{g.values}</strong> : null}
        </Fragment>
      ))}
    </>
  );
}

function ChangeBanner({
  change,
  suspect,
  onViewImpact,
  onOpenPlan,
}: {
  change: ChangeSummary;
  suspect: number;
  onViewImpact: () => void;
  onOpenPlan: () => void;
}) {
  const [showEdit, setShowEdit] = useState(false);
  const rewrite = rewriteText(change.reasons);
  const clipped = !rewrite && hitGroups(change.reasons).at(-1)?.values.endsWith('…');
  return (
    <SectionMessage
      appearance="warning"
      actions={[
        <SectionMessageAction key="impact" onClick={onViewImpact}>
          View impact
        </SectionMessageAction>,
        <SectionMessageAction key="plan" onClick={onOpenPlan}>
          Open plan
        </SectionMessageAction>,
        ...(change.text
          ? [
              <SectionMessageAction key="edit" onClick={() => setShowEdit((v) => !v)}>
                {showEdit ? 'Hide the edit' : 'Show the edit'}
              </SectionMessageAction>,
            ]
          : []),
      ]}
    >
      <Stack space="space.100">
        <Inline space="space.075" alignBlock="start">
          {change.risk ? <RiskLozenge risk={change.risk} /> : null}
          <Text as="p">
            Semantic change <RelTime iso={change.at} />
            {change.actor ? ` by ${change.actor}` : ''}: {rewrite ?? <Reasons change={change} />}
            {clipped ? ' ' : '. '}
            {plural(suspect, 'link')} suspect.
          </Text>
          <TermHelp terms={['semantic', 'suspect']} />
        </Inline>
        {showEdit && change.text ? <EditText before={change.text.before} after={change.text.after} /> : null}
      </Stack>
    </SectionMessage>
  );
}

/** The text before and after the edit, summary and description, as stored for the change. */
function EditText({ before, after }: { before: string; after: string }) {
  return (
    <Stack space="space.075">
      {(
        [
          ['Before', before],
          ['After', after],
        ] as const
      ).map(([label, text]) => (
        <Box key={label}>
          <Text as="p" weight="bold" size="small">
            {label}
          </Text>
          {text.split('\n').map((line, i) => (
            <Text as="p" key={i} size="small">
              {line}
            </Text>
          ))}
        </Box>
      ))}
    </Stack>
  );
}

function EditorialNotice({ change, onEscalated }: { change: ChangeSummary; onEscalated: () => void }) {
  const [open, setOpen] = useState(false);
  const words = change.reasons.map((h) => ruleWord(h.rule)).join(', ') || 'formatting only';
  return (
    <>
      <SectionMessage
        appearance="information"
        actions={<SectionMessageAction onClick={() => setOpen(true)}>Escalate to semantic</SectionMessageAction>}
      >
        <Inline space="space.075" alignBlock="start">
          <Text as="p">{`Editorial change: ${words}. No links affected.`}</Text>
          <TermHelp terms={['editorial']} />
        </Inline>
      </SectionMessage>
      {open ? <EscalateModal change={change} onClose={() => setOpen(false)} onDone={onEscalated} /> : null}
    </>
  );
}

const KIND_LABELS = ['tw-requirement', 'tw-hazard', 'tw-control', 'tw-test'];

function NotTraceItem() {
  return (
    <SectionMessage appearance="information" title="This issue is not part of the trace model">
      <Stack space="space.100">
        <Text as="p">Add one of these labels to include it:</Text>
        <Inline space="space.075" shouldWrap>
          {KIND_LABELS.map((l) => (
            <code key={l} className="tw-chip">
              {l}
            </code>
          ))}
        </Inline>
      </Stack>
    </SectionMessage>
  );
}

function NoLinks({ kind }: { kind: Kind | null }) {
  return (
    <SectionMessage appearance="information" title="No trace links yet">
      <Stack space="space.100">
        <Text as="p">Link this item to a test, a control or a hazard with any Jira link type.</Text>
        {kind === 'requirement' ? (
          <Inline space="space.100" alignBlock="center">
            <Lozenge appearance="moved">Coverage gap</Lozenge>
            <Text>No test verifies this requirement.</Text>
          </Inline>
        ) : null}
      </Stack>
    </SectionMessage>
  );
}

function PanelSkeleton() {
  return (
    <Stack space="space.200" testId="panel-skeleton">
      <span className="tw-visually-hidden" role="status">
        Loading
      </span>
      <Inline space="space.150">
        <SkeletonBar width="88px" />
        <SkeletonBar width="72px" />
        <SkeletonBar width="140px" />
      </Inline>
      {[0, 1, 2].map((i) => (
        <Inline key={i} space="space.200">
          <SkeletonBar width="40%" />
          <SkeletonBar width="15%" />
          <SkeletonBar width="25%" />
        </Inline>
      ))}
    </Stack>
  );
}

// ---- Links table ---------------------------------------------------------------------------

/** Said next to a run that did not come from a real bench or CI job. */
const RUN_SOURCE: Record<string, string> = { bench: '', manual: '', simulated: ' (simulated from Setup)', seed: ' (demo data)' };

const ATTEST_LABEL = 'Confirm link';

function ProvenBy({ link }: { link: LinkView }) {
  const p = link.provenBy;
  const s = link.suspectSince;
  if (link.state === 'suspect' && s && !p)
    return (
      <Stack space="space.0">
        <Text size="small">{s.issueKey && s.revision ? `Needs proof for ${s.issueKey} revision ${s.revision}` : 'Needs new proof'}</Text>
        <Text size="small" color="color.text.subtle">
          <RelTime iso={s.at} prefix="Changed " />
        </Text>
      </Stack>
    );
  if (!p) return <Text size="small" color="color.text.subtle">No evidence yet</Text>;
  const what =
    p.kind === 'attestation'
      ? `Confirmed by ${p.by ?? 'a reviewer'}`
      : p.kind === 'baseline'
        ? 'Baseline'
        : `${link.state === 'failed' ? 'Failed run' : 'Run'}${RUN_SOURCE[p.source ?? 'bench']}`;
  return (
    <Stack space="space.0">
      <Text size="small">{what}</Text>
      <Text size="small" color="color.text.subtle">
        {p.kind === 'run' ? `${p.summary} · ` : ''}
        <RelTime iso={p.at} />
      </Text>
    </Stack>
  );
}

function IndependenceRefused() {
  return (
    <div role="alert">
      <Inline space="space.075" alignBlock="start">
        <ErrorIcon label="Refused" color={token('color.icon.danger')} />
        <Stack space="space.050">
          <Inline space="space.075" alignBlock="start">
            <Text color="color.text.danger">You made the change that put this link in question. Someone else must confirm it.</Text>
            <TermHelp terms={['independentReviewer']} />
          </Inline>
          <Text size="small" color="color.text.subtle">
            Testing alone? Turn off &apos;Require an independent reviewer&apos; in{' '}
            <a
              href="#setup"
              onClick={(e) => {
                e.preventDefault();
                openSetupPage();
              }}
            >
              Tracewright setup
            </a>
            .
          </Text>
        </Stack>
      </Inline>
    </div>
  );
}

export function LinksTable({ links, onChanged }: { links: LinkView[]; onChanged: () => void }) {
  const [attesting, setAttesting] = useState<LinkView | null>(null);
  const [evidence, setEvidence] = useState<LinkView | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  return (
    <>
      <table className="tw-table">
        <caption className="tw-visually-hidden">Trace links of this item</caption>
        <thead>
          <tr>
            <th>Link</th>
            <th>
              <Inline space="space.050" alignBlock="center" as="span">
                State
                <TermHelp terms={['proven', 'suspect', 'failed', 'unproven']} />
              </Inline>
            </th>
            <th>Evidence</th>
            <th className="tw-action">Action</th>
          </tr>
        </thead>
        <tbody>
          {links.map((l) => (
            <Fragment key={l.linkId}>
              <tr className={refused === l.linkId ? 'tw-row-flagged' : undefined}>
                <td className="tw-nowrap">
                  <Inline space="space.050" alignBlock="center">
                    <ItemRef item={l.from} />
                    <Text color="color.text.subtle">{l.type}</Text>
                    <ItemRef item={l.to} />
                  </Inline>
                </td>
                <td>
                  <StateLozenge state={l.state} />
                </td>
                <td>
                  <ProvenBy link={l} />
                </td>
                <td className="tw-action">
                  <Stack space="space.050" alignInline="start">
                    {l.state !== 'proven' && l.type !== 'verifies' ? (
                      <Button spacing="compact" onClick={() => setAttesting(l)}>
                        {ATTEST_LABEL}
                      </Button>
                    ) : l.state !== 'proven' ? (
                      <Text size="small" color="color.text.subtle">
                        Needs a passing run
                      </Text>
                    ) : null}
                    {l.provenBy ? (
                      <Button spacing="compact" appearance="subtle" onClick={() => setEvidence(l)}>
                        View evidence
                      </Button>
                    ) : null}
                    {l.taskKey ? (
                      <Text size="small" color="color.text.subtle">
                        {`Task ${l.taskKey}`}
                      </Text>
                    ) : null}
                  </Stack>
                </td>
              </tr>
              {refused === l.linkId ? (
                <tr className="tw-row-flagged">
                  <td colSpan={4}>
                    <IndependenceRefused />
                  </td>
                </tr>
              ) : null}
            </Fragment>
          ))}
        </tbody>
      </table>
      {attesting ? (
        <AttestModal
          link={attesting}
          onClose={() => setAttesting(null)}
          onRefused={() => {
            setRefused(attesting.linkId);
            setAttesting(null);
          }}
          onDone={() => {
            setRefused(null);
            setAttesting(null);
            onChanged();
          }}
        />
      ) : null}
      {evidence?.provenBy ? <EvidenceModal link={evidence} onClose={() => setEvidence(null)} /> : null}
    </>
  );
}

function AttestModal({
  link,
  onClose,
  onRefused,
  onDone,
}: {
  link: LinkView;
  onClose: () => void;
  onRefused: () => void;
  onDone: () => void;
}) {
  const [note, setNote] = useState('');
  const label = ATTEST_LABEL;
  const linkText = `${link.from.redacted ? 'Hidden item' : link.from.issueKey} ${link.type} ${link.to.redacted ? 'Hidden item' : link.to.issueKey}`;
  return (
    <ConfirmModal
      title={label}
      confirmLabel={label}
      canConfirm={note.trim().length > 0}
      onClose={onClose}
      onConfirm={async () => {
        const r = await call('attestLink', { linkId: link.linkId, note: note.trim() });
        if (!r.ok && r.error.code === 'INDEPENDENCE_VIOLATION') {
          onRefused();
          return null;
        }
        if (!r.ok) return r.error;
        onDone();
        return null;
      }}
    >
      <Text as="p">
        {link.type === 'verifies'
          ? `Tracewright will record that you confirmed "${linkText}" for the current revisions: you ran the test by hand, or checked that it still covers the changed text. The link turns proven, and your name, the time and your note go into the audit log.`
          : `Tracewright will record that you confirmed "${linkText}" still holds for the current revisions. The link turns proven, and your name, the time and your note go into the audit log.`}
      </Text>
      <Stack space="space.050">
        <Label htmlFor="tw-attest-note">Note (required)</Label>
        <TextArea id="tw-attest-note" value={note} onChange={(e) => setNote(e.currentTarget.value)} maxLength={500} minimumRows={3} />
      </Stack>
    </ConfirmModal>
  );
}

function EvidenceModal({ link, onClose }: { link: LinkView; onClose: () => void }) {
  const p = link.provenBy!;
  const rows: [string, string][] = [
    ['Evidence', p.evidenceId],
    ['Kind', p.kind === 'run' ? `Verification run${RUN_SOURCE[p.source ?? 'bench']}` : p.kind === 'attestation' ? 'Confirmation by a person' : 'Baseline'],
    ['Recorded', exactTime(p.at)],
    ...(p.by ? ([['By', p.by]] as [string, string][]) : []),
    ['Summary', p.summary],
  ];
  return (
    <ModalTransition>
      <Modal onClose={onClose} width="medium">
        <ModalHeader hasCloseButton>
          <ModalTitle>Evidence</ModalTitle>
        </ModalHeader>
        <ModalBody>
          <dl className="tw-dl">
            {rows.map(([k, v]) => (
              <Fragment key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </Fragment>
            ))}
          </dl>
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
