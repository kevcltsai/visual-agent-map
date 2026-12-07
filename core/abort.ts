/** Creates a standard named cancellation error for source readers. */
export const abortError = (): Error => Object.assign(new Error("Aborted"), { name: "AbortError" });

/** The call's result, or a rejection the moment `signal` aborts: a provider that ignores abort must not hang Stop. */
export function untilAborted<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  if (signal.aborted) {
    // The caller has already started work. Its eventual rejection still needs an observer.
    void work.catch(() => undefined);
    return Promise.reject(new Error("aborted"));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(new Error("aborted"));
    signal.addEventListener("abort", onAbort, { once: true });
    const settle = (): void => signal.removeEventListener("abort", onAbort);
    work.then(
      value => {
        settle();
        resolve(value);
      },
      (error: unknown) => {
        settle();
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    );
  });
}

/** The error of a provider task that ran past its time limit: `code` lets callers tell it from other failures without reading the (translated) message. */
export const timeoutError = (message: string): Error => Object.assign(new Error(message), { code: "timeout" });

/** True for a {@link timeoutError}; a message that says "timed out" is accepted as a fallback for errors made elsewhere. */
export const isTimeoutError = (error: unknown): boolean =>
  (error as { code?: unknown } | null)?.code === "timeout" ||
  /time(d)?[\s-]?out/i.test(String((error as { message?: unknown } | null)?.message ?? error));

/** Waits `ms`, or less when `signal` aborts meanwhile; it never rejects. */
export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const done = (): void => {
      window.clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = window.setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}
