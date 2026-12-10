// Status: generated, not run
// ULIDs for every id that is not a Jira id. Callers receive a generator so tests and the
// engine never depend on the clock or on randomness.
import { randomBytes } from 'node:crypto';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export type IdGenerator = () => string;

/** 10 characters of milliseconds, then 16 random characters. Not monotonic within one millisecond. */
export function makeUlid(
  now: () => number = Date.now,
  random: (size: number) => Uint8Array = randomBytes,
): IdGenerator {
  return () => {
    let time = now();
    let head = '';
    for (let i = 0; i < 10; i++) {
      head = CROCKFORD[time % 32] + head;
      time = Math.floor(time / 32);
    }
    // 256 is a multiple of 32, so the low five bits of a byte are uniform.
    const bytes = random(16);
    let tail = '';
    for (let i = 0; i < 16; i++) tail += CROCKFORD[bytes[i] & 31];
    return head + tail;
  };
}

export const newId: IdGenerator = makeUlid();
