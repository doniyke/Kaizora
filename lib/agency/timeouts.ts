// Time limits for the library worker.
//
// A request that never answers would otherwise leave its job running (and
// heartbeating) forever, with the file stuck on "Analyzing…". Each network
// step gets its own limit, and the analyze job as a whole has one too, so a
// hang becomes an ordinary failure that the queue retries.
//
// Pure — the node:test suite loads this file directly.

export class TimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TimeoutError";
  }
}

/**
 * Settles like `promise`, or rejects with a TimeoutError after `ms`. The work
 * itself isn't cancelled — pass an AbortSignal to it where it accepts one.
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
