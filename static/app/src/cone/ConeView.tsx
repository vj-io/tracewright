// Status: generated, not run
// The cone with its notes and a "Show as list" alternative carrying the same content.
import { useId, useState } from 'react';
import DynamicTable from '@atlaskit/dynamic-table';
import Heading from '@atlaskit/heading';
import { Inline, Stack, Text } from '@atlaskit/primitives';
import Toggle from '@atlaskit/toggle';
import Tooltip from '@atlaskit/tooltip';
import type { ArtifactRef, Cone } from '@shared/types';
import { KIND_LABEL, plural } from '../format';
import { ItemRef, Note, StateLozenge } from '../components/ui';
import { ConeDiagram, ConeLegend } from './ConeDiagram';

/** Backends may send the pre-cap node count; the shared type does not carry it yet. */
type ConeWithTotal = Cone & { totalNodes?: number };

const isOriginNode = (cone: Cone, ref: ArtifactRef, ring: number) =>
  ring === 0 || (!ref.redacted && !cone.origin.redacted && ref.issueKey === cone.origin.issueKey);

export function ConeView({ cone, heading = 'Impact cone' }: { cone: ConeWithTotal; heading?: string }) {
  const [asList, setAsList] = useState(false);
  const toggleId = useId();
  const items = cone.nodes.filter((n) => !isOriginNode(cone, n.ref, n.ring));
  const direct = items.filter((n) => n.ring === 1).length;
  return (
    <Stack space="space.150">
      <Inline spread="space-between" alignBlock="center" shouldWrap rowSpace="space.100">
        <Inline space="space.150" alignBlock="baseline">
          <Heading size="small" as="h3">
            {heading}
          </Heading>
          <Tooltip content="Sum over the items in the cone of the severity weight (1, 3 or 9), multiplied by 0.7 for each ring beyond the first.">
            {(props) => (
              <span {...props} tabIndex={0}>
                <Text size="small" color="color.text.subtle">
                  Impact score{' '}
                </Text>
                <Text size="small" weight="bold">
                  {cone.score.toFixed(1)}
                </Text>
              </span>
            )}
          </Tooltip>
        </Inline>
        <Inline space="space.050" alignBlock="center">
          <label htmlFor={toggleId}>
            <Text size="small">Show as list</Text>
          </label>
          <Toggle id={toggleId} isChecked={asList} onChange={() => setAsList((v) => !v)} />
        </Inline>
      </Inline>
      <Text size="small" color="color.text.subtle">
        {`${plural(items.length, 'item')} reached: ${direct} directly affected, ${items.length - direct} exposed.`}
      </Text>
      {cone.hiddenCount > 0 ? (
        <Note icon="lock">
          {`${plural(cone.hiddenCount, 'item')} ${cone.hiddenCount === 1 ? 'is' : 'are'} hidden by your Jira permissions.`}
        </Note>
      ) : null}
      {cone.truncated ? (
        <Note icon="info">
          {cone.totalNodes
            ? `Showing the ${items.length} highest-impact items of ${cone.totalNodes}.`
            : `Showing the ${items.length} highest-impact items. More items are affected.`}
        </Note>
      ) : null}
      {asList ? (
        <ConeList cone={cone} />
      ) : (
        <Stack space="space.100">
          <ConeDiagram cone={cone} />
          <ConeLegend />
        </Stack>
      )}
    </Stack>
  );
}

const RING_TEXT = (ring: number, origin: boolean) =>
  origin ? 'Changed item' : ring === 1 ? '1, directly affected' : `${ring}, exposed`;

/** The accessible alternative: one row per item, with every cone link that touches it. */
export function ConeList({ cone }: { cone: Cone }) {
  const hasOrigin = cone.nodes.some((n) => isOriginNode(cone, n.ref, n.ring));
  const nodes = hasOrigin ? cone.nodes : [...cone.nodes, { ref: cone.origin, ring: 0, direction: 'up' as const }];
  const indexOf = (i: number) => (i >= 0 && i < cone.nodes.length ? i : nodes.length - 1);
  const rows = nodes
    .map((n, i) => ({ n, i, origin: isOriginNode(cone, n.ref, n.ring) }))
    .sort((a, b) => Number(b.origin) - Number(a.origin) || a.n.ring - b.n.ring)
    .map(({ n, i, origin }) => {
      const touching = cone.edges.filter((e) => indexOf(e.fromIndex) === i || indexOf(e.toIndex) === i);
      return {
        key: `n${i}`,
        cells: [
          {
            key: 'item',
            content: (
              <Stack>
                <ItemRef item={n.ref} withTitle />
                <Text size="small" color="color.text.subtle">
                  {n.ref.redacted ? 'Kind unknown' : KIND_LABEL[n.ref.kind]}
                </Text>
              </Stack>
            ),
          },
          {
            key: 'ring',
            content: (
              <Stack>
                <Text>{RING_TEXT(n.ring, origin)}</Text>
                {origin ? null : (
                  <Text size="small" color="color.text.subtle">
                    {n.direction === 'up' ? 'Upstream' : 'Downstream'}
                  </Text>
                )}
              </Stack>
            ),
          },
          {
            key: 'links',
            content: (
              <Stack space="space.050">
                {touching.map((e) => (
                  // The whole link on one line, written the same way as in the links table.
                  <Inline key={e.linkId} space="space.075" alignBlock="center" shouldWrap>
                    <StateLozenge state={e.state} />
                    <ItemRef item={nodes[indexOf(e.fromIndex)].ref} />
                    <Text size="small" color="color.text.subtle">{e.type}</Text>
                    <ItemRef item={nodes[indexOf(e.toIndex)].ref} />
                  </Inline>
                ))}
              </Stack>
            ),
          },
        ],
      };
    });
  return (
    <DynamicTable
      caption={<Text size="small" color="color.text.subtle">Items reached by this change</Text>}
      head={{
        cells: [
          { key: 'item', content: 'Item', width: 34 },
          { key: 'ring', content: 'Ring and direction', width: 18 },
          { key: 'links', content: 'Links in the cone', width: 48 },
        ],
      }}
      rows={rows}
      rowsPerPage={rows.length > 25 ? 25 : undefined}
    />
  );
}
