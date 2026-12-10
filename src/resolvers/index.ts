// Status: run locally
// PHASE-2 STUB. One `resolver` function serves every resolver name; each answers a well-formed
// INTERNAL envelope until phase 2 wires it to stored state.
import Resolver from '@forge/resolver';
import type { ResolverName } from '../shared/types';
import { fail } from '../lib/envelope';

export const RESOLVER_NAMES = [
  'getPanel',
  'getCone',
  'listChanges',
  'escalateChange',
  'attestLink',
  'getReadiness',
  'getPlan',
  'createTasks',
  'getSetup',
  'seedDemo',
  'reindexProject',
  'simulateBenchRun',
  'rotateBenchToken',
  'saveSettings',
  'getTeamContext',
  'exportAudit',
  'listAudit',
  'listVersions',
  'listProjects',
] as const satisfies readonly ResolverName[];

// Fails to compile if a resolver in the shared ResolverMap is missing above.
const everyNameListed: Exclude<ResolverName, (typeof RESOLVER_NAMES)[number]> extends never ? true : false = true;
void everyNameListed;

const definitions = new Resolver();
for (const name of RESOLVER_NAMES) {
  definitions.define(name, () => fail('INTERNAL', `${name} is not wired yet (phase 2).`));
}

export const resolver = definitions.getDefinitions();
