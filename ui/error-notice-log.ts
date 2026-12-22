let log: ((error: unknown) => void) | null = null;

/** The plugin registers where the raw error text goes (the debug log); a failure Notice never shows it. */
export function setErrorNoticeLog(write: ((error: unknown) => void) | null): void {
  log = write;
}

/** Writes the raw error to the registered log, if any. */
export function logErrorNotice(error: unknown): void {
  log?.(error);
}
