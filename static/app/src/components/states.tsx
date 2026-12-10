// Status: generated, not run
// The designed states every resolver call can land in (UX spec S1 state table).
import type { ReactNode } from 'react';
import SectionMessage, { SectionMessageAction } from '@atlaskit/section-message';
import Spinner from '@atlaskit/spinner';
import { Inline, Text } from '@atlaskit/primitives';
import type { ErrorCode } from '@shared/types';
import type { ApiError } from '../api';
import type { Loaded } from '../hooks';

// A plain sentence per error code; the server message is shown under it for detail.
const ERROR_SENTENCE: Record<ErrorCode, string> = {
  NOT_TRACE_ITEM: 'This issue is not part of the trace model.',
  SETUP_PENDING: 'Tracewright is finishing setup.',
  FORBIDDEN: 'You do not have permission to do this.',
  NOT_FOUND: 'Tracewright could not find this item. It may have been deleted.',
  INDEPENDENCE_VIOLATION: 'Someone other than the change author must confirm this link.',
  VALIDATION: 'Tracewright could not accept this input.',
  LINKING_DISABLED: 'Issue linking is turned off on this site.',
  RATE_LIMITED: 'Jira is busy.',
  GRAPH_UNAVAILABLE: 'Teamwork Graph is unavailable right now.',
  INTERNAL: 'Tracewright could not load this.',
};

export function errorSentence(code: ErrorCode): string {
  return ERROR_SENTENCE[code] ?? ERROR_SENTENCE.INTERNAL;
}

export function ErrorState({ error, onRetry }: { error: ApiError; onRetry?: () => void }) {
  return (
    <SectionMessage
      appearance="error"
      title={errorSentence(error.code)}
      actions={onRetry ? <SectionMessageAction onClick={onRetry}>Retry</SectionMessageAction> : undefined}
    >
      <Text as="p">{error.message}</Text>
      <Text as="p" size="small" color="color.text.subtle">
        {`Error code: ${error.code}`}
      </Text>
    </SectionMessage>
  );
}

export function SetupPending({ autoRetry, onRetry }: { autoRetry: boolean; onRetry: () => void }) {
  return (
    <SectionMessage
      appearance="information"
      title="Tracewright is finishing setup"
      actions={<SectionMessageAction onClick={onRetry}>Retry</SectionMessageAction>}
    >
      <Text as="p">Tracewright is finishing setup. This takes under a minute after install.</Text>
      <Text as="p" size="small" color="color.text.subtle">
        {autoRetry
          ? 'Checking again every 5 seconds.'
          : 'Still not ready after 2 minutes. Retry, or reload the page in a minute.'}
      </Text>
    </SectionMessage>
  );
}

export function RateLimited() {
  return (
    <SectionMessage appearance="warning">
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" label="Retrying" />
        <Text>Jira is busy. Retrying in 10 s.</Text>
      </Inline>
    </SectionMessage>
  );
}

/** Renders loading, setup pending, rate limited and error states, or the content. */
export function ResolverView<T>({
  state,
  onRetry,
  skeleton,
  children,
  onError,
}: {
  state: Loaded<T>;
  onRetry: () => void;
  skeleton?: ReactNode;
  children: (data: T) => ReactNode;
  /** Lets a view design its own state for particular codes; return null to fall through. */
  onError?: (error: ApiError) => ReactNode | null;
}) {
  if (state.status === 'loading') return <>{skeleton ?? <Spinner size="large" label="Loading" />}</>;
  if (state.status === 'ok') return <>{children(state.data)}</>;
  const custom = onError?.(state.error);
  if (custom) return <>{custom}</>;
  if (state.error.code === 'SETUP_PENDING')
    return <SetupPending autoRetry={state.autoRetry} onRetry={onRetry} />;
  if (state.error.code === 'RATE_LIMITED') return <RateLimited />;
  return <ErrorState error={state.error} onRetry={onRetry} />;
}
