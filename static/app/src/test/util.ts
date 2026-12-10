// Status: run locally
import { readQuery } from '../mock/bridge';
import type { Query } from '../mock/scenario';

/** Points the mock backend at a scenario step and forced states, as the dev server's URL does. */
export function mockUrl(params: string): Query {
  window.history.replaceState({}, '', `/?${params}`);
  const q = readQuery();
  return { step: q.step, flags: q.flags };
}
