// Status: generated, not run
// The only way the UI talks to the backend: typed `invoke` plus Jira navigation.
import { invoke, router } from '@forge/bridge';
import type { Envelope, ErrorCode, ResolverMap, ResolverName } from '@shared/types';

export type Payload<K extends ResolverName> = ResolverMap[K][0];
export type Result<K extends ResolverName> = ResolverMap[K][1];
export type ApiError = { code: ErrorCode; message: string };

/** Calls a resolver. A thrown bridge error or a malformed reply becomes an INTERNAL envelope,
 *  so every caller handles exactly one shape. */
export async function call<K extends ResolverName>(
  name: K,
  payload: Payload<K>,
): Promise<Envelope<Result<K>>> {
  try {
    const res: unknown = await invoke(name, payload as Record<string, unknown>);
    if (res && typeof res === 'object' && 'ok' in res) return res as Envelope<Result<K>>;
    return internal('The app sent a reply Tracewright could not read.');
  } catch (e) {
    return internal(e instanceof Error ? e.message : String(e));
  }
}

function internal(message: string): { ok: false; error: ApiError } {
  return { ok: false, error: { code: 'INTERNAL', message } };
}

export function openIssue(issueKey: string): void {
  void router.navigate(`/browse/${issueKey}`);
}

/** Opens the Tracewright project page; `tab` becomes the sub-path the page reads on load. */
export function openReleasePage(projectKey: string, tab?: string): void {
  void router.navigate({
    target: 'module',
    moduleKey: 'tw-release-page',
    projectKey,
    ...(tab ? { path: tab } : {}),
  });
}

export function openSetupPage(): void {
  void router.navigate({ target: 'module', moduleKey: 'tw-setup-page' });
}
