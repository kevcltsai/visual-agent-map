/** The run's refusals, apart from the run so the modules it hands work to can throw them without an import cycle. */
export type BookRunRefusal =
  | "busy"
  | "blocked"
  | "root"
  | "exists"
  | "unusable"
  | "missing"
  | "finished"
  | "budget"
  | "disposed"
  | "unreadable"
  | "not_gate1"
  | "not_gate"
  | "empty"
  | "not_stopped"
  | "instruction"
  /** The note has `ai-locked: true`: nothing is asked of the model. */
  | "ai_locked"
  /** Applying notes: a notes job already holds this map; a drive does; the job was cancelled; the map or card changed meanwhile; the backup failed; no note to apply. */
  | "notes_busy"
  | "drive_running"
  | "cancelled"
  /** A gate button pressed while the drive was still ending: the drive stopped, failed or ended meanwhile, so the press did nothing. */
  | "gate_cancelled"
  | "stale"
  | "backup_failed"
  | "nothing"
  /** A rewrite the reader allowed was for a text that has changed since: nothing is rewritten. */
  | "text_changed"
  /** An undo that would make a card the editor did not add disappear: nothing is changed. */
  | "unsafe"
  /** Refind: the picture is not one the fill placed and recorded (the reader's own, moved or doubled): it is not searched for again. */
  | "not_slot";
export class BookPipelineRunError extends Error {
  constructor(readonly code: BookRunRefusal) {
    super(`book pipeline refused: ${code}`);
    this.name = "BookPipelineRunError";
  }
}

/** An unexpected error's code: only its class name, never its message (which could carry a path or a title). */
export const internalCode = (error: unknown): string =>
  `internal_${(typeof (error as { name?: unknown } | null)?.name === "string" ? (error as { name: string }).name : "unknown").replace(/[^A-Za-z0-9_]/g, "_").slice(0, 40)}`;
