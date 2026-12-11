// Status: run locally
// Small shared pieces: lozenges, issue references, times, cards.
import { useId, type ReactNode } from 'react';
import CheckMarkIcon from '@atlaskit/icon/core/check-mark';
import CrossIcon from '@atlaskit/icon/core/cross';
import InfoIcon from '@atlaskit/icon/core/information-circle';
import LockIcon from '@atlaskit/icon/core/lock-locked';
import QuestionIcon from '@atlaskit/icon/core/question-circle';
import StatusInfoIcon from '@atlaskit/icon/core/status-information';
import WarningIcon from '@atlaskit/icon/core/warning';
import Lozenge from '@atlaskit/lozenge';
import Heading from '@atlaskit/heading';
import { Box, Inline, Stack, Text, xcss } from '@atlaskit/primitives';
import { token } from '@atlaskit/tokens';
import Tooltip from '@atlaskit/tooltip';
import type { ArtifactRef, ChangeRisk, Classification, Kind, LinkState, Severity } from '@shared/types';
import { openIssue } from '../api';
import { KIND_LABEL, STATE_LABEL, exactTime, relTime } from '../format';
import { useNow } from '../hooks';
import { GLOSSARY, RISK_LABEL, definitionsText, type TermKey } from './glossary';
import './help.css';

const STATE_LOOK = {
  proven: { appearance: 'success', icon: CheckMarkIcon },
  suspect: { appearance: 'moved', icon: WarningIcon },
  failed: { appearance: 'removed', icon: CrossIcon },
  unproven: { appearance: 'default', icon: QuestionIcon },
} as const;

/** State is never colour alone: the word and an icon travel with every state. */
export function StateLozenge({ state, count }: { state: LinkState; count?: number }) {
  const look = STATE_LOOK[state];
  return (
    <Lozenge appearance={look.appearance} iconBefore={look.icon}>
      {count === undefined ? STATE_LABEL[state] : `${STATE_LABEL[state]} ${count}`}
    </Lozenge>
  );
}

export function KindLozenge({ kind }: { kind: Kind }) {
  return <Lozenge appearance="inprogress">{KIND_LABEL[kind]}</Lozenge>;
}

export function ClassificationLozenge({ value }: { value: Classification }) {
  return value === 'semantic' ? (
    <Lozenge appearance="new">Semantic</Lozenge>
  ) : (
    <Lozenge appearance="default">Editorial</Lozenge>
  );
}

/** Which semantic change to check first; the definition is on hover and keyboard focus. */
export function RiskLozenge({ risk }: { risk: ChangeRisk }) {
  return risk === 'high' ? (
    <Term term="highRisk">
      <Lozenge appearance="removed">{RISK_LABEL.high}</Lozenge>
    </Term>
  ) : (
    <Term term="lowRisk">
      <Lozenge appearance="default">{RISK_LABEL.low}</Lozenge>
    </Term>
  );
}

export function GateLozenge({ ready, open }: { ready: boolean; open: number }) {
  return ready ? (
    <Lozenge appearance="success" iconBefore={CheckMarkIcon} spacing="spacious">
      Audit-ready
    </Lozenge>
  ) : (
    <Lozenge appearance="moved" iconBefore={WarningIcon} spacing="spacious">
      {`Not ready: ${open} open`}
    </Lozenge>
  );
}

export function SeverityText({ value }: { value: Severity }) {
  return value === 3 ? (
    <Text weight="bold" color="color.text.danger">
      Severity 3
    </Text>
  ) : (
    <Text color={value === 2 ? 'color.text' : 'color.text.subtle'}>{`Severity ${value}`}</Text>
  );
}

/** An issue key that opens the issue, or "Hidden item" with no key for redacted references. */
export function ItemRef({ item, withTitle }: { item: ArtifactRef; withTitle?: boolean }) {
  if (item.redacted) {
    return (
      <Inline space="space.050" alignBlock="center" as="span">
        <LockIcon label="" size="small" color={token('color.icon.subtle')} />
        <Text color="color.text.subtlest">Hidden item</Text>
      </Inline>
    );
  }
  return (
    <span>
      <IssueKey issueKey={item.issueKey} href={item.url} />
      {withTitle ? <Text color="color.text.subtle">{` ${item.title}`}</Text> : null}
    </span>
  );
}

/** An issue key as a link that opens the issue in Jira. */
export function IssueKey({ issueKey, href }: { issueKey: string; href?: string }) {
  return (
    <a
      href={href ?? `/browse/${issueKey}`}
      onClick={(e) => {
        e.preventDefault();
        openIssue(issueKey);
      }}
    >
      {issueKey}
    </a>
  );
}

/** Relative time; the exact time is in a tooltip that keyboard focus also opens. */
export function RelTime({ iso, prefix = '' }: { iso: string; prefix?: string }) {
  const now = useNow();
  return (
    <Tooltip content={exactTime(iso)}>
      {(props) => (
        <time {...props} dateTime={iso} tabIndex={0}>
          {prefix + relTime(iso, now)}
        </time>
      )}
    </Tooltip>
  );
}

const cardStyle = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.large',
  padding: 'space.300',
  backgroundColor: 'elevation.surface',
});

/** A setup card; `need` tags it Required or Optional next to its heading. */
export function Card({ title, need, children }: { title: string; need?: 'required' | 'optional'; children: ReactNode }) {
  return (
    <Box xcss={cardStyle} as="section">
      <Stack space="space.200">
        <Inline space="space.100" alignBlock="center">
          <Heading size="medium" as="h2">
            {title}
          </Heading>
          {need ? (
            <Lozenge appearance={need === 'required' ? 'inprogress' : 'default'}>
              {need === 'required' ? 'Required' : 'Optional'}
            </Lozenge>
          ) : null}
        </Inline>
        {children}
      </Stack>
    </Box>
  );
}

const codeStyle = xcss({
  backgroundColor: 'color.background.neutral',
  borderRadius: 'radius.small',
  padding: 'space.100',
  overflowX: 'auto',
});

export function CodeBlock({ children, label }: { children: string; label: string }) {
  return (
    <Box xcss={codeStyle}>
      <pre aria-label={label} className="tw-pre">
        {children}
      </pre>
    </Box>
  );
}

const skeletonStyle = xcss({ backgroundColor: 'color.skeleton', borderRadius: 'radius.small' });

export function SkeletonBar({ width, height = 16 }: { width: string; height?: number }) {
  return <Box xcss={skeletonStyle} style={{ width, height }} />;
}

const noteStyle = xcss({
  backgroundColor: 'color.background.neutral',
  borderRadius: 'radius.small',
  paddingBlock: 'space.075',
  paddingInline: 'space.100',
});

/** A quiet one-line note: hidden items, truncation. */
export function Note({ icon, children }: { icon: 'lock' | 'info'; children: ReactNode }) {
  const Icon = icon === 'lock' ? LockIcon : InfoIcon;
  return (
    <Box xcss={noteStyle}>
      <Inline space="space.075" alignBlock="center">
        <Icon label="" size="small" color={token('color.icon.subtle')} />
        <Text size="small">{children}</Text>
      </Inline>
    </Box>
  );
}

/** A word with a dotted underline; hover or keyboard focus shows its glossary definition, and
 *  screen readers get the definition as the word's description. */
export function Term({ term, children }: { term: TermKey; children?: ReactNode }) {
  const id = useId();
  const { definition } = GLOSSARY[term];
  return (
    <>
      <Tooltip content={definition} isScreenReaderAnnouncementDisabled>
        {(props) => (
          <span {...props} tabIndex={0} className="tw-term" aria-describedby={id}>
            {children ?? GLOSSARY[term].term}
          </span>
        )}
      </Tooltip>
      <span id={id} hidden>
        {definition}
      </span>
    </>
  );
}

/** An info icon with an explanation in its tooltip; screen readers read `label` as its name. */
export function InfoTip({ content, label }: { content: ReactNode; label: string }) {
  return (
    <Tooltip content={content} isScreenReaderAnnouncementDisabled>
      {(props) => (
        <span {...props} tabIndex={0} role="img" className="tw-info" aria-label={label}>
          <StatusInfoIcon label="" color={token('color.icon.subtle')} size="small" />
        </span>
      )}
    </Tooltip>
  );
}

/** An info icon that explains one or more terms, for places where a word sits inside a sentence. */
export function TermHelp({ terms }: { terms: TermKey[] }) {
  const content =
    terms.length === 1 ? (
      GLOSSARY[terms[0]].definition
    ) : (
      <Stack space="space.075">
        {terms.map((t) => (
          <span key={t}>
            <strong>{GLOSSARY[t].term}:</strong> {GLOSSARY[t].definition}
          </span>
        ))}
      </Stack>
    );
  return <InfoTip content={content} label={definitionsText(terms)} />;
}
