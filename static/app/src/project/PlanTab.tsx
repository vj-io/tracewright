// Status: run locally
// S2 Plan tab: who should re-verify what, with the Teamwork Graph status said out loud.
import { useEffect, useState } from 'react';
import Button from '@atlaskit/button/new';
import DynamicTable from '@atlaskit/dynamic-table';
import { Inline, Stack, Text } from '@atlaskit/primitives';
import SectionMessage from '@atlaskit/section-message';
import Tooltip from '@atlaskit/tooltip';
import type { PlanItem, TeamContext } from '@shared/types';
import { call } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';
import { ResolverView } from '../components/states';
import { IssueKey, ItemRef, RiskLozenge, SeverityText } from '../components/ui';
import { plural } from '../format';
import { useResolver } from '../hooks';

/** The exact banner copy for each Teamwork Graph status (UX spec S2); `skipped` shows nothing. */
export function teamBannerText(team: TeamContext): string | null {
  switch (team.status) {
    case 'ok':
      return `Reviewers suggested from ${team.teams.length > 1 ? 'teams' : 'team'} ${team.teams.map((t) => t.name).join(', ')} (Teamwork Graph).`;
    case 'empty':
      return 'No team is linked to this space. Suggesting item owners.';
    case 'unavailable':
      return 'Teamwork Graph is unavailable right now. Suggesting item owners.';
    case 'skipped':
      return null;
  }
}

const SOURCE: Record<NonNullable<PlanItem['suggestedOwner']>['source'], string> = {
  'teamwork-graph': 'from Teamwork Graph',
  'item-owner': 'item owner',
  'project-lead': 'project lead',
};

export function PlanTab({ projectKey, fixVersion }: { projectKey: string; fixVersion?: string }) {
  const team = useResolver('getTeamContext', { projectKey });
  const plan = useResolver('getPlan', { projectKey, fixVersion });
  // getPlan reads only the cached team context; once getTeamContext has filled the cache,
  // refresh the plan so suggested owners come from the team on the first view too.
  const teamSettled = team.state.status !== 'loading';
  const refreshPlan = plan.refresh;
  useEffect(() => {
    if (teamSettled) refreshPlan();
  }, [teamSettled, refreshPlan]);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<{ created: number; skipped: number } | null>(null);
  const banner = team.state.status === 'ok' ? teamBannerText(team.state.data) : null;

  return (
    <Stack space="space.300">
      {banner ? (
        <SectionMessage appearance="information">
          <Text as="p">{banner}</Text>
        </SectionMessage>
      ) : null}
      <ResolverView state={plan.state} onRetry={plan.reload}>
        {(items) => {
          const toCreate = items.filter((i) => !i.taskKey).length;
          if (items.length === 0)
            return (
              <SectionMessage appearance="success" title="Nothing to re-verify">
                <Text as="p">Every link in scope is proven. New work appears here after the next semantic change.</Text>
              </SectionMessage>
            );
          return (
            <Stack space="space.200">
              <Inline spread="space-between" alignBlock="center" shouldWrap>
                <Text>{`${plural(items.length, 'item')} to re-verify, ordered by severity, then risk.`}</Text>
                {toCreate > 0 ? (
                  <Button appearance="primary" onClick={() => setConfirming(true)}>
                    Create tasks
                  </Button>
                ) : (
                  <Tooltip content="Every item already has a task.">
                    <Button appearance="primary" isDisabled>
                      Create tasks
                    </Button>
                  </Tooltip>
                )}
              </Inline>
              {result ? (
                <SectionMessage appearance="success">
                  <Text as="p">
                    {`Created ${plural(result.created, 'task')} in ${projectKey}.`}
                    {result.skipped ? ` ${plural(result.skipped, 'item')} already had a task and ${result.skipped === 1 ? 'was' : 'were'} skipped.` : ''}
                  </Text>
                </SectionMessage>
              ) : null}
              <PlanTable items={items} />
              {confirming ? (
                <ConfirmModal
                  title="Create tasks"
                  confirmLabel="Create tasks"
                  onClose={() => setConfirming(false)}
                  onConfirm={async () => {
                    const r = await call('createTasks', { projectKey, fixVersion });
                    if (!r.ok) return r.error;
                    setResult({ created: r.data.created.length, skipped: r.data.skipped });
                    setConfirming(false);
                    plan.refresh();
                    return null;
                  }}
                >
                  <Text as="p">
                    {`Create ${plural(toCreate, 'Jira task')} in ${projectKey}? Each names its suggested owner in the description. Items that already have a task are skipped.`}
                  </Text>
                  <Text as="p" size="small" color="color.text.subtle">
                    Each task is labelled tracewright-reverify. Tracewright creates at most 25 tasks per click.
                  </Text>
                </ConfirmModal>
              ) : null}
            </Stack>
          );
        }}
      </ResolverView>
    </Stack>
  );
}

function PlanTable({ items }: { items: PlanItem[] }) {
  return (
    <DynamicTable
      head={{
        cells: [
          { key: 'type', content: 'Type', width: 9 },
          { key: 'what', content: 'What', width: 24 },
          { key: 'why', content: 'Why', width: 30 },
          { key: 'sev', content: 'Severity', width: 10 },
          { key: 'owner', content: 'Suggested owner', width: 17 },
          { key: 'task', content: 'Task', width: 10 },
        ],
      }}
      rows={items.map((i) => ({
        key: i.key,
        cells: [
          { key: 'type', content: i.type === 'rerun' ? 'Re-run' : 'Re-confirm' },
          {
            key: 'what',
            content: (
              <Inline space="space.050" alignBlock="center" shouldWrap>
                <ItemRef item={i.link.from} />
                <Text color="color.text.subtle">{i.link.type}</Text>
                <ItemRef item={i.link.to} />
              </Inline>
            ),
          },
          {
            key: 'why',
            content: i.risk ? (
              <Stack space="space.050">
                <span>
                  <RiskLozenge risk={i.risk} />
                </span>
                <Text>{i.reason}</Text>
              </Stack>
            ) : (
              i.reason
            ),
          },
          { key: 'sev', content: <SeverityText value={i.effSeverity} /> },
          {
            key: 'owner',
            content: i.suggestedOwner ? (
              <Stack space="space.0">
                <Text>{i.suggestedOwner.displayName}</Text>
                <Text size="small" color="color.text.subtle">
                  {SOURCE[i.suggestedOwner.source]}
                </Text>
              </Stack>
            ) : (
              <Text color="color.text.subtle">{i.note ?? 'Unassigned'}</Text>
            ),
          },
          { key: 'task', content: i.taskKey ? <IssueKey issueKey={i.taskKey} /> : '—' },
        ],
      }))}
    />
  );
}
