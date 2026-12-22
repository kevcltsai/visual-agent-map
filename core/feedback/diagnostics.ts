import type { LogEntry } from "../../log-manager";
import { LatestSnapshotWriter, readStoreValue, writeStoreAtomically, type StoreAdapter } from "../../store-adapter";
import { isRecord } from "../is-record";
import { describeError, safeStack } from "./error-text";

/**
 * What happened lately on this device, so that a problem can be repeated from a report: the buttons pressed, the
 * failures and the crashes. `text` and `stack` are raw and stay in the plugin folder; a report carries only what
 * `diagnosticText` makes of them.
 */
export interface DiagnosticEntry {
  at: string;
  kind: "start" | "press" | "log" | "crash";
  text: string;
  stack?: string;
}

export const DIAGNOSTIC_LIMIT = 400;
const TEXT_LENGTH = 600;
const STACK_LENGTH = 3000;
const WRITE_DELAY_MS = 2000;
const KINDS = ["start", "press", "log", "crash"];

const isEntry = (value: unknown): value is DiagnosticEntry =>
  isRecord(value) &&
  typeof value.at === "string" &&
  KINDS.includes(value.kind as string) &&
  typeof value.text === "string" &&
  (value.stack === undefined || typeof value.stack === "string");

/** The record itself: the newest entries, kept over a restart so that a crash can still be reported afterwards. */
export class DiagnosticRecord {
  private entries: DiagnosticEntry[] = [];
  private file: { adapter: StoreAdapter; path: string } | null = null;
  private timer: number | null = null;
  /** A failed write is not logged: the log line would ask for the next write. The record then lives in memory only. */
  private readonly writer = new LatestSnapshotWriter(
    async () => {
      if (this.file) await writeStoreAtomically(this.file.adapter, this.file.path, JSON.stringify(this.entries));
    },
    () => undefined
  );

  constructor(private readonly now: () => number = Date.now) {}

  /** Reads what earlier sessions left and keeps the record in `path` from here on. An unreadable file is started over. */
  async keepIn(adapter: StoreAdapter, path: string): Promise<void> {
    const earlier = await readStoreValue(adapter, path, text => {
      const saved: unknown = JSON.parse(text);
      return Array.isArray(saved) ? saved.filter(isEntry) : [];
    }).catch(() => []);
    this.entries = [...(earlier ?? []), ...this.entries].slice(-DIAGNOSTIC_LIMIT);
    this.file = { adapter, path };
  }

  add(kind: DiagnosticEntry["kind"], text: string, stack?: string): void {
    this.entries.push({
      at: new Date(this.now()).toISOString(),
      kind,
      text: text.slice(0, TEXT_LENGTH),
      ...(stack ? { stack: stack.slice(0, STACK_LENGTH) } : {})
    });
    if (this.entries.length > DIAGNOSTIC_LIMIT) this.entries.splice(0, this.entries.length - DIAGNOSTIC_LIMIT);
    if (kind === "log" || kind === "crash") this.write();
    else this.timer ??= window.setTimeout(() => this.write(), WRITE_DELAY_MS);
  }
  /** Failures and warnings of the debug log; its other lines tell nothing a report needs. */
  log({ level, message, stack }: LogEntry): void {
    if (level === "error" || level === "warn") this.add("log", message, stack);
  }
  list(): readonly DiagnosticEntry[] {
    return this.entries;
  }
  private write(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
    this.writer.request();
  }
  async flush(): Promise<void> {
    if (this.timer !== null) this.write();
    await this.writer.flush();
  }
}

/** The record as a report carries it: button names, VAM's own wording of a failure and positions in VAM's code, no value a note could be in. */
export function diagnosticText(entries: readonly DiagnosticEntry[]): string {
  return entries
    .map(({ at, kind, text, stack }) => {
      const shown = kind === "log" || kind === "crash" ? describeError(text) : text;
      return [`${at}  ${kind.padEnd(5)}  ${shown}`, ...(stack ? safeStack(stack) : [])].join("\n");
    })
    .join("\n");
}
