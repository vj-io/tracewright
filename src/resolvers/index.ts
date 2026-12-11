// Status: run locally
// One `resolver` function serves every resolver name. Each call checks schema:version first
// (SETUP_PENDING), runs as the calling user and answers an envelope; nothing is thrown to the UI.
import Resolver from '@forge/resolver';
import { getSchemaVersion } from '../adapters/kvs';
import { fail, guard, ok } from '../lib/envelope';
import { SCHEMA_VERSION } from '../migrations';
import type { ResolverName } from '../shared/types';
import { auditResolvers } from './audit';
import type { Handlers } from './context';
import { panelResolvers } from './panel';
import { releaseResolvers } from './release';
import { setupResolvers } from './setup';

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
  'listTraceLinks',
] as const satisfies readonly ResolverName[];

// Fails to compile if a resolver in the shared ResolverMap is missing above.
const everyNameListed: Exclude<ResolverName, (typeof RESOLVER_NAMES)[number]> extends never ? true : false = true;
void everyNameListed;

// Fails to compile if a name has no handler.
const handlers: Handlers = { ...panelResolvers, ...releaseResolvers, ...setupResolvers, ...auditResolvers };

type Request = { payload?: Record<string, unknown>; context?: { accountId?: string; siteUrl?: string; cloudId?: string } };

const definitions = new Resolver();
for (const name of RESOLVER_NAMES) {
  definitions.define(name, ({ payload, context }: Request) =>
    guard(async () => {
      const version = await getSchemaVersion();
      if (version === null || version < SCHEMA_VERSION) {
        return fail('SETUP_PENDING', 'Tracewright is still setting up its database. Try again in a minute.');
      }
      const accountId = context?.accountId;
      if (!accountId) return fail('FORBIDDEN', 'Tracewright needs a signed-in Jira user.');
      const handler = handlers[name] as (p: unknown, c: { accountId: string; siteUrl?: string; cloudId?: string }) => Promise<unknown>;
      return ok(await handler(payload ?? {}, { accountId, siteUrl: context.siteUrl, cloudId: context.cloudId }));
    }),
  );
}

export const resolver = definitions.getDefinitions();
