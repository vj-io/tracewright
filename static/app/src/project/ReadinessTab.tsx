// Status: generated, not run
// S2 Readiness tab: the hero number and gate, the state bar, blockers and coverage gaps.
import DynamicTable from '@atlaskit/dynamic-table';
import Heading from '@atlaskit/heading';
import Lozenge from '@atlaskit/lozenge';
import { Box, Inline, Stack, Text, xcss } from '@atlaskit/primitives';
import type { LinkState, Readiness } from '@shared/types';
import { openSetupPage } from '../api';
import { ResolverView } from '../components/states';
import { GateLozenge, ItemRef, Note, RelTime, SeverityText, StateLozenge } from '../components/ui';
import { linkSeverity, plural } from '../format';
import { useResolver } from '../hooks';
import { stateFill } from '../theme';

const ORDER: LinkState[] = ['proven', 'suspect', 'failed', 'unproven'];
const heroStyle = xcss({
  padding: 'space.300',
  borderRadius: 'radius.large',
  backgroundColor: 'elevation.surface.sunken',
});

export function ReadinessTab({ projectKey, fixVersion }: { projectKey: string; fixVersion?: string }) {
  const r = useResolver('getReadiness', { projectKey, fixVersion });
  // The plan carries each blocker's suggested owner; Readiness itself does not.
  const plan = useResolver('getPlan', { projectKey, fixVersion });
  const owners = new Map(
    plan.state.status === 'ok' ? plan.state.data.map((i) => [i.link.linkId, i.suggestedOwner?.displayName]) : [],
  );
  return (
    <ResolverView state={r.state} onRetry={r.reload}>
      {(data) =>
        data.counts.units === 0 ? (
          <EmptyReadiness />
        ) : (
          <Stack space="space.400">
            <Hero data={data} />
            {data.hiddenCount > 0 ? (
              <Note icon="lock">{`${plural(data.hiddenCount, 'item')} ${data.hiddenCount === 1 ? 'is' : 'are'} hidden by your Jira permissions and not listed.`}</Note>
            ) : null}
            <Stack space="space.100">
              <Heading size="small" as="h2">
                Blockers
              </Heading>
              <DynamicTable
                head={{
                  cells: [
                    { key: 'link', content: 'Link', width: 38 },
                    { key: 'state', content: 'State', width: 14 },
                    { key: 'sev', content: 'Severity', width: 14 },
                    { key: 'since', content: 'Since', width: 16 },
                    { key: 'owner', content: 'Owner', width: 18 },
                  ],
                }}
                rows={data.blockers.map((l) => ({
                  key: l.linkId,
                  cells: [
                    {
                      key: 'link',
                      content: (
                        <Inline space="space.050" alignBlock="center" shouldWrap>
                          <ItemRef item={l.from} />
                          <Text color="color.text.subtle">{l.type}</Text>
                          <ItemRef item={l.to} />
                        </Inline>
                      ),
                    },
                    { key: 'state', content: <StateLozenge state={l.state} /> },
                    { key: 'sev', content: <SeverityText value={linkSeverity(l)} /> },
                    {
                      key: 'since',
                      content: (l.suspectSince?.at ?? l.provenBy?.at) ? <RelTime iso={(l.suspectSince?.at ?? l.provenBy?.at)!} /> : '—',
                    },
                    { key: 'owner', content: owners.get(l.linkId) ?? '—' },
                  ],
                }))}
                emptyView={<Text>No blocking links. Every link in scope is proven.</Text>}
              />
            </Stack>
            <Stack space="space.100">
              <Heading size="small" as="h2">
                Coverage gaps
              </Heading>
              {data.gaps.length === 0 ? (
                <Text>No coverage gaps.</Text>
              ) : (
                <ul className="tw-list">
                  {data.gaps.map((g, i) => (
                    <li key={i}>
                      <Inline space="space.100" alignBlock="center" shouldWrap>
                        <Lozenge appearance="moved">Coverage gap</Lozenge>
                        <span>
                          <ItemRef item={g.item} /> {g.rule === 'NO_TEST' ? 'has no test' : 'has no control'}
                        </span>
                        {g.item.redacted ? null : <Text color="color.text.subtle">{g.item.title}</Text>}
                      </Inline>
                    </li>
                  ))}
                </ul>
              )}
            </Stack>
          </Stack>
        )
      }
    </ResolverView>
  );
}

function Hero({ data }: { data: Readiness }) {
  const c = data.counts;
  const open = c.suspect + c.failed + c.unproven;
  return (
    <Box xcss={heroStyle}>
      <Stack space="space.250">
        <Inline space="space.400" alignBlock="center" shouldWrap rowSpace="space.200">
          <Stack space="space.050">
            <span className="tw-hero-number" aria-label={`${data.percent ?? 0} percent proven`}>
              {`${data.percent ?? 0}%`}
            </span>
            <Text size="small" color="color.text.subtle">
              {`${c.proven} of ${plural(c.units, 'unit')} proven${data.fixVersion ? ` in ${data.fixVersion}` : ''}`}
            </Text>
          </Stack>
          <Stack space="space.100">
            <Box>
              <GateLozenge ready={data.gate === 'ready'} open={open} />
            </Box>
            <Text size="small" color="color.text.subtle">
              Ready means no suspect, failed or unproven links in scope.
            </Text>
            <Text size="small" color="color.text.subtlest">
              Units are trace links plus coverage gaps. <RelTime iso={data.computedAt} prefix="Computed " />
            </Text>
          </Stack>
        </Inline>
        <StateBar counts={c} />
      </Stack>
    </Box>
  );
}

export function StateBar({ counts }: { counts: Readiness['counts'] }) {
  const label = ORDER.map((s) => `${counts[s]} ${s}`).join(', ');
  return (
    <Stack space="space.100">
      <div className="tw-bar" role="img" aria-label={`Link states: ${label}`}>
        {ORDER.filter((s) => counts[s] > 0).map((s) => (
          <div
            key={s}
            className={`tw-bar-seg tw-bar-${s}`}
            style={{ flexGrow: counts[s], backgroundColor: stateFill[s] }}
            title={`${counts[s]} ${s}`}
          />
        ))}
      </div>
      <Inline space="space.150" shouldWrap>
        {ORDER.map((s) => (
          <StateLozenge key={s} state={s} count={counts[s]} />
        ))}
      </Inline>
    </Stack>
  );
}

function EmptyReadiness() {
  return (
    <Stack space="space.100">
      <Text as="p">No trace items in this project yet.</Text>
      <Text as="p">
        <a
          href="#setup"
          onClick={(e) => {
            e.preventDefault();
            openSetupPage();
          }}
        >
          Open Tracewright setup
        </a>{' '}
        to load the VX-200 demo or re-index this project.
      </Text>
    </Stack>
  );
}
