// Status: generated, not run
// Times are ISO 8601 UTC strings at the edges and DATETIME ('YYYY-MM-DD HH:MM:SS', UTC) in SQL.

export type Clock = () => Date;
export const systemClock: Clock = () => new Date();

/** ISO without milliseconds, because DATETIME keeps whole seconds and round trips must match. */
export function toIso(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function toSqlDateTime(iso: string | Date): string {
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  return toIso(date).replace('T', ' ').replace('Z', '');
}

/** Forge SQL may hand DATETIME back as a string or a Date; both are UTC. */
export function fromSqlDateTime(value: string | Date | null | undefined): string | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  if (value instanceof Date) return toIso(value);
  const text = value.includes('T') ? value : value.replace(' ', 'T');
  return toIso(new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(text) ? text : `${text}Z`));
}

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** A full date and time with an explicit zone, so it names one instant. */
export function isIsoInstant(text: string): boolean {
  if (!ISO_INSTANT.test(text)) return false;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return false;
  // Date rolls 2026-13-40 over instead of failing, so check the calendar fields survived.
  const [y, m, d] = text.slice(0, 10).split('-').map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}
