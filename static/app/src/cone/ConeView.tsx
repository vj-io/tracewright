// Status: run locally
// The cone with its notes and a "Show as list" alternative carrying the same content.
import { useEffect, useId, useRef, useState } from 'react';
import DynamicTable from '@atlaskit/dynamic-table';
import Heading from '@atlaskit/heading';
import { Inline, Stack, Text } from '@atlaskit/primitives';
import Toggle from '@atlaskit/toggle';
import Tooltip from '@atlaskit/tooltip';
import type { ArtifactRef, Cone } from '@shared/types';
import { KIND_LABEL, plural } from '../format';
import { ItemRef, Note, StateLozenge, TermHelp } from '../components/ui';
import { ConeDiagram, ConeLegend } from './ConeDiagram';
import { GEOMETRY } from './layout';

export const SCORE_HELP = 'Weighted by hazard severity and reach; higher means more to re-verify.';

const isOriginNode = (cone: Cone, ref: ArtifactRef, ring: number) =>
  ring === 0 || (!ref.redacted && !cone.origin.redacted && ref.issueKey === cone.origin.issueKey);

/** Width of the element, kept current; 0 until the first measurement. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, width };
}

export function ConeView({ cone, heading = 'Impact cone', caption }: { cone: Cone; heading?: string; caption?: string }) {
  const { ref, width } = useWidth();
  // Below the list threshold the diagram would be too small to read, so the list is the default.
  const [choice, setChoice] = useState<boolean | null>(null);
  const narrow = width > 0 && width < GEOMETRY.listBelow;
  const asList = choice ?? narrow;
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
          <TermHelp terms={['impactCone']} />
          <Tooltip content={SCORE_HELP}>
            {(props) => (
              <span {...props} tabIndex={0} aria-label={`Impact score ${cone.score.toFixed(1)}. ${SCORE_HELP}`}>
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
            <Text size="small">{narrow && choice === null ? 'Show as list (narrow view)' : 'Show as list'}</Text>
          </label>
          <Toggle id={toggleId} isChecked={asList} onChange={() => setChoice(!asList)} />
        </Inline>
      </Inline>
      <Text size="small" color="color.text.subtle">
        {`${plural(items.length, 'item')} reached: ${direct} directly affected, ${items.length - direct} indirect.`}
      </Text>
      {caption ? (
        <Text size="small" color="color.text.subtle">
          {caption}
        </Text>
      ) : null}
      {cone.hiddenCount > 0 ? (
        <Note icon="lock">
          {`${plural(cone.hiddenCount, 'item')} ${cone.hiddenCount === 1 ? 'is' : 'are'} hidden by your Jira permissions.`}
        </Note>
      ) : null}
      {cone.truncated ? (
        <Note icon="info">
          {cone.totalNodes
            ? // totalNodes counts like nodes.length, origin included when the nodes list it.
              `Showing ${items.length} of ${cone.totalNodes - (cone.nodes.length - items.length)} items, highest impact first.`
            : `Showing ${items.length} items, highest impact first. More items are affected.`}
        </Note>
      ) : null}
      <div ref={ref}>
        {asList ? (
          <ConeList cone={cone} />
        ) : (
          <Stack space="space.100">
            <ConeDiagram cone={cone} width={width} />
            <ConeLegend />
          </Stack>
        )}
      </div>
    </Stack>
  );
}

const RING_TEXT = (ring: number, origin: boolean) =>
  origin ? 'Changed item' : ring === 1 ? '1, directly affected' : `${ring}, indirect`;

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
