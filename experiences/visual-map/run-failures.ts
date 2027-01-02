import { PathMap } from "../../core/moved-paths";
import { failureReason, type NotePatch } from "../../repository";
import type { RunRepository } from "./topic-run-ports";

/** Why a topic's last run failed, where its note could not be written (read-only, held by another program): the card reads it here. */
export class RunFailures {
  private readonly unwritten = new PathMap<string>();

  of(path: string): string | undefined {
    return this.unwritten.get(path);
  }
  clear(path: string): void {
    this.unwritten.delete(path);
  }
  /** A run that could not even mark its note as running. */
  keep(path: string, error: unknown): void {
    this.unwritten.set(path, failureReason(error));
  }

  /** Gives the note its status after a run. A failure the note cannot take is kept here, so that it is still told. */
  async settle(repo: RunRepository, path: string, patch: Pick<NotePatch, "status" | "lastError">): Promise<void> {
    // Taken off the map while the AI ran: nobody waits for this result, and there is no note to give a status.
    if (repo.hasNote?.(path) === false) return;
    try {
      if (repo.settleRunningNote) await repo.settleRunningNote(path, patch);
      else await repo.updateNote(path, patch);
    } catch (error) {
      if (!patch.lastError) throw error;
      this.unwritten.set(path, patch.lastError);
    }
  }
}
