// Status: generated, not run
// Every resolver answers with an envelope and never throws to the UI.
import type { Envelope, ErrorCode } from '../shared/types';

export const ok = <T>(data: T): Envelope<T> => ({ ok: true, data });

export const fail = (code: ErrorCode, message: string): Envelope<never> => ({
  ok: false,
  error: { code, message },
});

/** Thrown inside handlers when the error code and message are meant for the caller. */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

/** Runs a handler and turns anything it throws into an error envelope. Unknown errors are logged, not shown. */
export async function guard<T>(handler: () => Promise<Envelope<T>> | Envelope<T>): Promise<Envelope<T>> {
  try {
    return await handler();
  } catch (error) {
    if (error instanceof AppError) return fail(error.code, error.message);
    console.error('Unexpected error in handler', error);
    return fail('INTERNAL', 'Something went wrong. Try again in a moment.');
  }
}
