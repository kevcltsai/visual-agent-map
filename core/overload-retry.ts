import { abortableSleep, abortError, isTimeoutError } from "./abort";

/** The waits before a call the provider refused as overloaded is sent again; the Claude CLI has already retried for minutes by then. */
const OVERLOAD_WAITS_MS: readonly number[] = [60_000, 120_000];

/** The provider's servers are overloaded (Claude: "API Error: 529 Overloaded"). Quota, sign-in, network and timeouts are not this. */
export const isOverloaded = (error: unknown): boolean =>
  /API Error: 529\b|\boverloaded(?:_error)?\b/i.test(error instanceof Error ? error.message : String(error));

/** Runs `call`, and again after each wait while it fails as overloaded. Any other failure, the last one, and Stop end it at once. */
export async function retryOverloaded<T>(signal: AbortSignal, call: () => Promise<T>): Promise<T> {
  for (const wait of OVERLOAD_WAITS_MS) {
    try {
      return await call();
    } catch (error) {
      if (signal.aborted || !isOverloaded(error)) throw error;
    }
    await abortableSleep(wait, signal);
    if (signal.aborted) throw abortError();
  }
  return call();
}

/** {@link retryOverloaded} for a card that others build on: a call that ran past the time limit is also sent once more. */
export async function retryForOthers<T>(signal: AbortSignal, call: () => Promise<T>): Promise<T> {
  try {
    return await retryOverloaded(signal, call);
  } catch (error) {
    if (signal.aborted || !isTimeoutError(error)) throw error;
  }
  return retryOverloaded(signal, call);
}
