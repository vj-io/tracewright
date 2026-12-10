// Status: run locally
// S2 Audit tab: the append-only log as one plain sentence per event, filterable, exportable as CSV.
// The enum names stay in the CSV and in a tooltip on each sentence.
import { useState } from 'react';
import Button from '@atlaskit/button/new';
import DynamicTable from '@atlaskit/dynamic-table';
import { Box, Inline, Stack, Text, xcss } from '@atlaskit/primitives';
import Select from '@atlaskit/select';
import Tooltip from '@atlaskit/tooltip';
import type { AuditEntry, LinkState } from '@shared/types';
import names from '../../../../names.json';
import { call, type ApiError } from '../api';
import { ErrorState, ResolverView } from '../components/states';
import { RelTime, StateLozenge } from '../components/ui';
import { plural, reasonsText, STATE_LABEL } from '../format';
import { useResolver } from '../hooks';

/** A sentence is text with link states in it; the states render as lozenges. */
export type AuditPart = string | { state: LinkState };
export type AuditSentence = { parts: AuditPart[]; note?: string };
type Ctx = { who: string; item: string; link: string; d: Record<string, unknown> };

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const num = (v: unknown) => (typeof v === 'number' ? v : undefined);
const isState = (v: unknown): v is LinkState => typeof v === 'string' && v in STATE_LABEL;
const reasons = (d: Record<string, unknown>) =>
  str(d.rule) ? ` (${reasonsText([{ rule: String(d.rule), before: str(d.before), after: str(d.after) }])})` : '';
const RUN_SOURCE: Record<string, string> = { bench: 'bench', simulated: 'simulated', seed: 'baseline', manual: 'manual' };

/** One entry per names.json auditActions value; a test fails when one is missing. */
export const AUDIT_EVENTS: Record<string, { label: string; sentence: (c: Ctx) => AuditSentence }> = {
  ARTIFACT_REGISTERED: {
    label: 'Item added to the trace model',
    sentence: ({ who, item, d }) => ({
      parts: [`${who} added ${item} to the trace model${str(d.kind) ? ` as a ${d.kind}` : ''}`],
    }),
  },
  CHANGE_EDITORIAL: {
    label: 'Editorial change',
    sentence: ({ who, item, d }) => ({ parts: [`${who} made an editorial change to ${item}${reasons(d)}`] }),
  },
  CHANGE_SEMANTIC: {
    label: 'Semantic change',
    sentence: ({ who, item, d }) => ({ parts: [`${who} made a semantic change to ${item}${reasons(d)}`] }),
  },
  CHANGE_ESCALATED: {
    label: 'Change escalated',
    sentence: ({ who, item, d }) => ({ parts: [`${who} escalated the change to ${item} to semantic`], note: str(d.reason) }),
  },
  LINK_ADDED: {
    label: 'Link added',
    sentence: ({ who, link }) => ({ parts: [`${who} added the link ${link}`] }),
  },
  LINK_REMOVED: {
    label: 'Link removed',
    sentence: ({ who, link }) => ({ parts: [`${who} removed the link ${link}`] }),
  },
  LINK_STATE_CHANGED: {
    label: 'Link state changed',
    sentence: ({ who, link, d }) =>
      isState(d.from) && isState(d.to)
        ? { parts: [`${who} moved ${link} from`, { state: d.from }, 'to', { state: d.to }] }
        : isState(d.to)
          ? { parts: [`${who} moved ${link} to`, { state: d.to }] }
          : { parts: [`${who} recomputed the state of ${link}`] },
  },
  EVIDENCE_RECORDED: {
    label: 'Run recorded',
    sentence: ({ who, item, d }) => {
      const result = d.result === 'pass' ? 'a passing' : d.result === 'fail' ? 'a failing' : 'a';
      const source = RUN_SOURCE[String(d.source)] ?? '';
      return { parts: [`${who} recorded ${result}${source ? ` ${source}` : ''} run of ${item}`], note: str(d.summary) };
    },
  },
  LINK_ATTESTED: {
    label: 'Link confirmed',
    sentence: ({ who, link, d }) => ({ parts: [`${who} confirmed ${link}`], note: str(d.note) }),
  },
  TASKS_CREATED: {
    label: 'Tasks created',
    sentence: ({ who, d }) => {
      const keys = Array.isArray(d.created) ? d.created.map(String) : [];
      const n = num(d.created) ?? num(d.count) ?? (keys.length || undefined);
      const list = keys.length ? `: ${keys.join(', ')}` : '';
      return { parts: [`${who} created ${n === undefined ? 'tasks' : plural(n, 'task')} from the plan${list}`] };
    },
  },
  IMPACT_RECORD_POSTED: {
    label: 'Impact record posted',
    sentence: ({ who, item, d }) => ({
      parts: [
        `${who} posted the change impact record on ${item}${num(d.suspectLinks) !== undefined ? `: ${plural(num(d.suspectLinks)!, 'link')} suspect` : ''}`,
      ],
    }),
  },
  GRAPH_PUBLISHED: {
    label: 'Evidence published',
    sentence: ({ who, item }) => ({ parts: [`${who} published evidence for ${item} to Teamwork Graph`] }),
  },
  SEED_LOADED: {
    label: 'Demo loaded',
    sentence: ({ who, item, d }) => {
      const issues = num(d.issues);
      return { parts: [`${who} loaded the VX-200 demo into ${item}${issues !== undefined ? `: ${plural(issues, 'issue')}` : ''}`] };
    },
  },
  SETTINGS_CHANGED: {
    label: 'Settings changed',
    sentence: ({ who }) => ({ parts: [`${who} changed the Tracewright settings`] }),
  },
  BENCH_TOKEN_ROTATED: {
    label: 'Bench token rotated',
    sentence: ({ who }) => ({ parts: [`${who} rotated the bench token; the old token no longer works`] }),
  },
  REINDEXED: {
    label: 'Project re-indexed',
    sentence: ({ who, item }) => ({ parts: [`${who} re-indexed ${item}`] }),
  },
  BENCH_AUTH_FAILED: {
    label: 'Bench call refused',
    sentence: () => ({ parts: ['A bench call was refused because its token did not match'] }),
  },
};

/** Builds the sentence for one entry: actor, then what happened to which issue or link. */
export function auditSentence(e: AuditEntry): AuditSentence {
  const d = e.detail ?? {};
  const who = !e.actor || e.actor === 'app' ? 'Tracewright' : e.actor === 'bench' ? 'The test bench' : e.actor;
  // Issue keys, never internal ids: an issue or project target is a key; anything else needs a key in the detail.
  const item =
    e.targetType === 'issue' || e.targetType === 'project'
      ? e.targetId
      : (str(d.issueKey) ?? str(d.testKey) ?? (e.targetType === 'evidence' ? 'a test' : 'an item'));
  const link = str(d.link) ?? 'a trace link';
  const event = AUDIT_EVENTS[e.action];
  return event ? event.sentence({ who, item, link, d }) : { parts: [`${who}: ${e.action.toLowerCase().replace(/_/g, ' ')}`] };
}

/** The sentence as plain text, for screen readers and tests. */
export function sentenceText(s: AuditSentence): string {
  return s.parts.map((p) => (typeof p === 'string' ? p : STATE_LABEL[p.state])).join(' ');
}

type Option = { label: string; value: string };
const ALL: Option = { label: 'All events', value: '' };
const ACTIONS: Option[] = [ALL, ...names.auditActions.map((a) => ({ label: AUDIT_EVENTS[a]?.label ?? a, value: a }))];
const filterStyle = xcss({ width: '280px' });

function Sentence({ entry }: { entry: AuditEntry }) {
  const s = auditSentence(entry);
  return (
    <Stack space="space.050">
      <Tooltip content={entry.action}>
        {(props) => (
          <span {...props} className="tw-sentence">
            <Inline space="space.075" alignBlock="center" shouldWrap>
              {s.parts.map((p, i) =>
                typeof p === 'string' ? <Text key={i}>{p}</Text> : <StateLozenge key={i} state={p.state} />,
              )}
            </Inline>
          </span>
        )}
      </Tooltip>
      {s.note ? (
        <Text size="small" color="color.text.subtle">
          {`“${s.note}”`}
        </Text>
      ) : null}
    </Stack>
  );
}

export function AuditTab({ projectKey }: { projectKey: string }) {
  const [action, setAction] = useState<Option>(ALL);
  const r = useResolver('listAudit', { projectKey, action: action.value || undefined, limit: 200 });
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<ApiError | null>(null);

  async function exportCsv() {
    setExporting(true);
    setExportError(null);
    const res = await call('exportAudit', { projectKey });
    setExporting(false);
    if (!res.ok) return setExportError(res.error);
    const url = URL.createObjectURL(new Blob([res.data.csv], { type: 'text/csv' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: res.data.filename });
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="center" shouldWrap rowSpace="space.100">
        <Box xcss={filterStyle}>
          <Select<Option>
            inputId="tw-audit-filter"
            aria-label="Filter events"
            options={ACTIONS}
            value={action}
            onChange={(v) => setAction(v ?? ALL)}
          />
        </Box>
        <Inline space="space.150" alignBlock="center">
          <Text size="small" color="color.text.subtle">
            Entries are append-only.
          </Text>
          <Button onClick={() => void exportCsv()} isLoading={exporting}>
            Export CSV
          </Button>
        </Inline>
      </Inline>
      {exportError ? <ErrorState error={exportError} onRetry={() => void exportCsv()} /> : null}
      <ResolverView state={r.state} onRetry={r.reload}>
        {(rows) => (
          <DynamicTable
            head={{
              cells: [
                { key: 'when', content: 'When', width: 14 },
                { key: 'event', content: 'Event', width: 86 },
              ],
            }}
            rows={rows.map((e) => ({
              key: e.auditId,
              cells: [
                { key: 'when', content: <RelTime iso={e.at} /> },
                { key: 'event', content: <Sentence entry={e} /> },
              ],
            }))}
            rowsPerPage={20}
            emptyView={
              <Text>{action.value ? `No “${action.label}” events yet.` : 'No events yet.'}</Text>
            }
          />
        )}
      </ResolverView>
    </Stack>
  );
}
