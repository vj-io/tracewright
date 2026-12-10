// Status: generated, not run
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ErrorCode, ResolverName } from '@shared/types';
import { call, type ApiError, type Payload, type Result } from './api';

// UX spec S1 states: setup pending retries every 5 s for 2 minutes; rate limited retries in 10 s.
export const SETUP_RETRY_MS = 5_000;
export const SETUP_RETRY_WINDOW_MS = 120_000;
export const RATE_LIMIT_RETRY_MS = 10_000;

export type Loaded<T> =
  | { status: 'loading' }
  | { status: 'ok'; data: T }
  | { status: 'error'; error: ApiError; autoRetry: boolean };

export type ResolverHandle<T> = {
  state: Loaded<T>;
  /** Manual retry: shows loading and restarts the setup-pending retry window. */
  reload: () => void;
  /** Background refresh: keeps the current content on screen while it runs. */
  refresh: () => void;
};

function retryDelay(code: ErrorCode, pendingSince: { current: number | null }): number | null {
  if (code === 'RATE_LIMITED') return RATE_LIMIT_RETRY_MS;
  if (code !== 'SETUP_PENDING') return null;
  pendingSince.current ??= Date.now();
  return Date.now() - pendingSince.current < SETUP_RETRY_WINDOW_MS ? SETUP_RETRY_MS : null;
}

export function useResolver<K extends ResolverName>(
  name: K,
  payload: Payload<K>,
): ResolverHandle<Result<K>> {
  const key = `${name}:${JSON.stringify(payload)}`;
  const [state, setState] = useState<Loaded<Result<K>>>({ status: 'loading' });
  const generation = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingSince = useRef<number | null>(null);
  const payloadRef = useRef(payload);
  payloadRef.current = payload;

  const run = useCallback(
    async (mode: 'load' | 'refresh') => {
      clearTimeout(timer.current);
      const mine = ++generation.current;
      if (mode === 'load') setState({ status: 'loading' });
      const res = await call(name, payloadRef.current);
      if (mine !== generation.current) return; // superseded by a newer request or unmounted
      if (res.ok) {
        pendingSince.current = null;
        setState({ status: 'ok', data: res.data });
        return;
      }
      const delay = retryDelay(res.error.code, pendingSince);
      if (delay !== null) timer.current = setTimeout(() => void run('refresh'), delay);
      // A failed background refresh keeps the content already on screen.
      setState((prev) =>
        mode === 'refresh' && prev.status === 'ok'
          ? prev
          : { status: 'error', error: res.error, autoRetry: delay !== null },
      );
    },
    // `key` stands in for name + payload; payload is read through the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );

  useEffect(() => {
    pendingSince.current = null;
    void run('load');
    return () => {
      generation.current++;
      clearTimeout(timer.current);
    };
  }, [run]);

  const reload = useCallback(() => {
    pendingSince.current = null;
    void run('load');
  }, [run]);
  const refresh = useCallback(() => void run('refresh'), [run]);
  return { state, reload, refresh };
}

/** Current time, re-read on an interval so relative times stay true. */
export function useNow(intervalMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
