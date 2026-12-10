// Status: generated, not run
// What every resolver handler gets, and the checks they share: payload fields and Jira permissions
// asked as the calling user (architecture 6).
import { userJira } from '../adapters/jira';
import { AppError } from '../lib/envelope';
import type { ResolverMap, ResolverName } from '../shared/types';

export type Ctx = { accountId: string; siteUrl?: string; cloudId?: string };

export type Handler<N extends ResolverName> = (payload: Partial<ResolverMap[N][0]>, ctx: Ctx) => Promise<ResolverMap[N][1]>;
export type Handlers = { [N in ResolverName]: Handler<N> };

/** A required string field, trimmed, at most `max` characters. */
export function text(value: unknown, field: string, max = 255): string {
  if (typeof value !== 'string' || value.trim() === '') throw new AppError('VALIDATION', `${field} is required.`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new AppError('VALIDATION', `${field} is longer than ${max} characters.`);
  return trimmed;
}

export function optionalText(value: unknown, field: string, max = 255): string | undefined {
  return value === undefined || value === null || value === '' ? undefined : text(value, field, max);
}

export async function requireAdmin(): Promise<void> {
  const { ADMINISTER } = await userJira.myPermissions(['ADMINISTER']);
  if (!ADMINISTER) throw new AppError('FORBIDDEN', 'Only a Jira admin can do this.');
}

export async function requireProjectPermission(permission: 'EDIT_ISSUES' | 'BROWSE_PROJECTS', projectKey: string): Promise<void> {
  const held = await userJira.myPermissions([permission], projectKey);
  if (!held[permission]) {
    const what = permission === 'EDIT_ISSUES' ? 'edit issues in' : 'browse';
    throw new AppError('FORBIDDEN', `You need permission to ${what} ${projectKey}.`);
  }
}
