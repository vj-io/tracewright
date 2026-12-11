// Status: run locally
// S2 Readiness tab: the hero number and gate, the state bar, and one Blockers table that
// holds both open links and coverage gaps, so its count matches the gate.
import type { ReactNode } from 'react';
import DynamicTable from '@atlaskit/dynamic-table';
import Heading from '@atlaskit/heading';
import Lozenge from '@atlaskit/lozenge';
import { Box, Inline, Stack, Text, xcss } from '@atlaskit/primitives';
import SectionMessage from '@atlaskit/section-message';
import type { Envelope, LinkState, Readiness } from '@shared/types';
import { call } from '../api';
import { ExportCsvButton, type CsvFile } from '../components/ExportCsv';
import { ResolverView } from '../components/states';
import { GateLozenge, ItemRef, Note, RelTime, SeverityText, StateLozenge, Term, TermHelp } from '../components/ui';
import { csvFileName, traceMatrixCsv } from '../csv';
import { linkSeverity, plural } from '../format';
import { useResolver } from '../hooks';
import { stateFill } from '../theme';
import { FirstRun } from './FirstRun';

const ORDER: LinkState[] = ['proven', 'suspect', 'failed', 'unproven'];
const heroStyle = xcss({
  padding: 'space.300',
  borderRadius: 'radius.large',
  backgroundColor: 'elevation.surface.sunken',
});

type Gap = Readiness['gaps'][number];
const gapWhat = (g: Gap) => (g.rule === 'NO_TEST' ? 'has no test' : 'has no control');
const gapKey = (g: Gap) => (g.item.redacted ? 'Hidden item' : g.item.issueKey);

/** "All trace links are proven. 1 coverage gap remains: VENT-14 has no test." */
export function onlyGapsText(gaps: Gap[]): string {
  const list = gaps.map((g) => `${gapKey(g)} ${gapWhat(g)}`).join(', ');
  return `All trace links are proven. ${plural(gaps.length, 'coverage gap')} ${gaps.length === 1 ? 'remains' : 'remain'}: ${list}.`;
}

/** The trace matrix: every link in scope, read when the user asks for it. */
async function traceMatrixFile(projectKey: string, fixVersion?: string): Promise<Envelope<CsvFile>> {
  const res = await call('listTraceLinks', { projectKey, fixVersion });
  return res.ok ? { ok: true, data: { filename: csvFileName(projectKey, 'trace-matrix'), csv: traceMatrixCsv(res.data) } } : res;
}

export function ReadinessTab({ projectKey, fixVersion }: { projectKey: string; fixVersion?: string }) {
  const r = useResolver('getReadiness', { projectKey, fixVersion });
  return (
    <ResolverView state={r.state} onRetry={r.reload}>
      {(data) =>
        data.counts.units === 0 ? (
          <FirstRun projectKey={projectKey} />
        ) : (
          <Stack space="space.400">
            <Hero
              data={data}
              action={<ExportCsvButton what="trace matrix" load={() => traceMatrixFile(projectKey, fixVersion)} />}
            />
            {data.hiddenCount > 0 ? (
              <Note icon="lock">{`${plural(data.hiddenCount, 'item')} ${data.hiddenCount === 1 ? 'is' : 'are'} hidden by your Jira permissions.`}</Note>
            ) : null}
            <Blockers data={data} />
          </Stack>
        )
      }
    </ResolverView>
  );
}

function Blockers({ data }: { data: Readiness }) {
  const open = data.blockers.length + data.gaps.length;
  return (
    <Stack space="space.150">
      {data.processingRuns ? (
        <SectionMessage appearance="information">
          <Text as="p">
            {`${plural(data.processingRuns, 'bench run')} still being processed. The figures change as ${
              data.processingRuns === 1 ? 'it finishes' : 'they finish'
            }; reload in a minute.`}
          </Text>
        </SectionMessage>
      ) : null}
      <Inline space="space.100" alignBlock="baseline">
        <Heading size="small" as="h2">
          Blockers
        </Heading>
        <Text color="color.text.subtle">{`${open} open`}</Text>
      </Inline>
      {data.blockers.length === 0 && data.gaps.length > 0 ? (
        <SectionMessage appearance="success">
          <Text as="p">{onlyGapsText(data.gaps)}</Text>
        </SectionMessage>
      ) : null}
      <DynamicTable
        head={{
          cells: [
            { key: 'link', content: 'Link or item', width: 38 },
            { key: 'state', content: 'State', width: 14 },
            { key: 'sev', content: 'Severity', width: 14 },
            { key: 'since', content: 'Since', width: 16 },
            { key: 'owner', content: 'Owner', width: 18 },
          ],
        }}
        rows={[
          ...data.blockers.map((l) => ({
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
              { key: 'owner', content: l.owner?.displayName ?? '—' },
            ],
          })),
          ...data.gaps.map((g, i) => ({
            key: `gap-${i}`,
            cells: [
              {
                key: 'link',
                content: (
                  <Inline space="space.050" alignBlock="center" shouldWrap>
                    <ItemRef item={g.item} />
                    <Text color="color.text.subtle">{gapWhat(g)}</Text>
                  </Inline>
                ),
              },
              { key: 'state', content: <Lozenge appearance="moved">Coverage gap</Lozenge> },
              { key: 'sev', content: g.item.redacted ? '—' : <SeverityText value={g.item.effSeverity} /> },
              { key: 'since', content: '—' },
              { key: 'owner', content: g.rule === 'NO_TEST' ? 'Add a test' : 'Add a control' },
            ],
          })),
        ]}
        emptyView={
          <SectionMessage appearance="success" title="Nothing blocks this release">
            <Text as="p">Every trace link is proven and every item is covered.</Text>
          </SectionMessage>
        }
      />
    </Stack>
  );
}

function Hero({ data, action }: { data: Readiness; action: ReactNode }) {
  const c = data.counts;
  const open = c.suspect + c.failed + c.unproven;
  return (
    <Box xcss={heroStyle}>
      <Stack space="space.250">
        <Stack space="space.100">
          <Inline spread="space-between" alignBlock="center" shouldWrap rowSpace="space.150">
            <Inline space="space.200" alignBlock="center" shouldWrap>
              <span className="tw-hero-number" aria-label={`${data.percent ?? 0} percent proven`}>
                {`${data.percent ?? 0}%`}
              </span>
              <GateLozenge ready={data.gate === 'ready'} open={open} />
            </Inline>
            {action}
          </Inline>
          <Inline space="space.075" alignBlock="center">
            <Text size="small" color="color.text.subtle">
              {`${c.proven} of ${plural(c.units, 'unit')} proven${data.fixVersion ? ` in ${data.fixVersion}` : ''} · `}
              <RelTime iso={data.computedAt} prefix="computed " />
            </Text>
            <TermHelp terms={['readiness', 'gate']} />
          </Inline>
        </Stack>
        <StateBar counts={c} suspectRisk={data.suspectRisk} />
      </Stack>
    </Box>
  );
}

/** "(6 high risk, 3 words changed)" after the suspect count; nothing when no link is suspect. */
export const riskSplit = (counts: Readiness['counts'], split?: Readiness['suspectRisk']) =>
  split && counts.suspect > 0 ? `(${split.high} high risk, ${split.low} words changed)` : '';

export function StateBar({ counts, suspectRisk }: { counts: Readiness['counts']; suspectRisk?: Readiness['suspectRisk'] }) {
  const split = riskSplit(counts, suspectRisk);
  const label = ORDER.map((s) => `${counts[s]} ${s}${s === 'suspect' && split ? ` ${split}` : ''}`).join(', ');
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
      <Inline space="space.250" shouldWrap>
        {ORDER.map((s) => (
          <Inline key={s} space="space.075" alignBlock="center">
            <span className={`tw-swatch tw-bar-${s}`} style={{ backgroundColor: stateFill[s] }} aria-hidden />
            <Text size="small">
              <Term term={s} />
            </Text>
            <Text size="small" weight="bold">
              {String(counts[s])}
            </Text>
            {s === 'suspect' && split ? (
              <Text size="small" color="color.text.subtle">
                {split}
              </Text>
            ) : null}
          </Inline>
        ))}
      </Inline>
    </Stack>
  );
}
