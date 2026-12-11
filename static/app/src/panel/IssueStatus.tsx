// Status: run locally
// The issue sidebar status (module tw-issue-status): link states with counts, the latest change and
// where the full panel is. It reads the issue panel's own call and refreshes the same way.
import { Box, Inline, Stack, Text } from '@atlaskit/primitives';
import Spinner from '@atlaskit/spinner';
import type { ChangeSummary, LinkState, PanelView } from '@shared/types';
import { ResolverView } from '../components/states';
import { Note, RelTime, RiskLozenge, SkeletonBar, StateLozenge, Term } from '../components/ui';
import { ruleWord, shortReasons } from '../format';
import { usePanel } from './IssuePanel';

const STATES: LinkState[] = ['proven', 'suspect', 'failed', 'unproven'];
export const NOT_TRACED = 'Not traced by Tracewright.';
export const PANEL_HINT = 'Full detail: open Tracewright from this issue’s Apps menu.';

export function IssueStatus({ issueKey }: { issueKey: string }) {
  const { state, reload } = usePanel(issueKey);
  return (
    <Box padding="space.100">
      <ResolverView
        state={state}
        onRetry={reload}
        skeleton={<StatusSkeleton />}
        onError={(e) =>
          e.code === 'NOT_TRACE_ITEM' ? (
            <Text as="p" color="color.text.subtle">
              {NOT_TRACED}
            </Text>
          ) : null
        }
      >
        {(data) => <StatusBody data={data} />}
      </ResolverView>
    </Box>
  );
}

/** "Semantic: number 20 → 30 · 2 minutes ago" then the risk badge, or "Editorial: spelling", the words the panel's banner and notice use. */
function ChangeLine({ change }: { change: ChangeSummary }) {
  const semantic = change.classification === 'semantic';
  const what = semantic ? shortReasons(change.reasons) : change.reasons.map((h) => ruleWord(h.rule)).join(', ') || 'formatting only';
  return (
    <Text as="p" size="small">
      <Term term={change.classification}>{semantic ? 'Semantic' : 'Editorial'}</Term>
      {`: ${what} · `}
      <RelTime iso={change.at} />
      {change.risk ? (
        <>
          {' '}
          <RiskLozenge risk={change.risk} />
        </>
      ) : null}
    </Text>
  );
}

function StatusBody({ data }: { data: PanelView }) {
  const hidden = data.item.redacted || data.links.some((l) => l.from.redacted || l.to.redacted);
  return (
    <Stack space="space.100">
      <Inline space="space.075" alignBlock="center" shouldWrap rowSpace="space.075">
        {/* One short tooltip per lozenge: the sidebar frame is only as tall as its content, so a
            tooltip holding all four definitions would be cut off. */}
        {STATES.map((s) => (
          <Term key={s} term={s}>
            <StateLozenge state={s} count={data.links.filter((l) => l.state === s).length} />
          </Term>
        ))}
      </Inline>
      {data.pending ? (
        <Inline space="space.075" alignBlock="center">
          <Spinner size="small" label="Recomputing" />
          <Text size="small">Recomputing after your edit…</Text>
        </Inline>
      ) : null}
      {data.latestChange ? (
        <ChangeLine change={data.latestChange} />
      ) : (
        <Text as="p" size="small" color="color.text.subtle">
          No change recorded yet.
        </Text>
      )}
      {hidden ? <Note icon="lock">Some linked items are hidden by your Jira permissions.</Note> : null}
      <Text as="p" size="small" color="color.text.subtle">
        {PANEL_HINT}
      </Text>
    </Stack>
  );
}

function StatusSkeleton() {
  return (
    <Stack space="space.100" testId="status-skeleton">
      <span className="tw-visually-hidden" role="status">
        Loading
      </span>
      <Inline space="space.075">
        <SkeletonBar width="64px" />
        <SkeletonBar width="64px" />
        <SkeletonBar width="56px" />
      </Inline>
      <SkeletonBar width="70%" />
    </Stack>
  );
}
