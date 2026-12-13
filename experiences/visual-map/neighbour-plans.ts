import { effectiveOrder } from "../../core/book-pipeline/model";
import {
  parseCardPrompt,
  dropEntryLine,
  dropParentLine,
  dropEntryNaming,
  neighbourLineTitle,
  retargetNeighbourLine,
  rewriteNeighbourLine,
  type NeighbourCard
} from "../../core/book-pipeline/plan-text";
import type { NotePatch } from "../../repository";
import { neighbourPosition } from "../../core/book-pipeline/plan-edit";
import { mayRewriteRaw } from "../../core/book-pipeline/body-integrity";
import { type Drive, type PipelineCard, type GuardOptions } from "./book-run-types";
import { structureOf, neighbourSides, neighbourCardOf, summaryText } from "./run-place";

/** What the neighbour lines need from the runner. `dead` is asked again after every wait: nothing here caches it. */
export interface NeighbourPlansHost {
  dead(drive: Drive): boolean;
  mayOverwriteCard(drive: Drive, nodeId: string, raw: string): boolean;
  readCard(path: string): Promise<PipelineCard>;
  /** The AI writer's guarded write; the caller says it rejects an AI-locked card (`rejectAiCard: true`) in its own call. */
  updateNoteGuarded(path: string, patch: NotePatch, options: GuardOptions & { rejectAiCard: true }): Promise<unknown>;
}

/** The `前一張` / `後一張` lines of the planned chapters, kept in step with the current order. No AI call. */
export class NeighbourPlans {
  constructor(private readonly host: NeighbourPlansHost) {}

  /**
   * After a single-chapter rerun: the left neighbour's `後一張` line and the right neighbour's `前一張` line are rewritten to the rerun
   * chapter's new "this chapter covers" sentence. Only that line of the Prompt changes (the chapter text, so its integrity fingerprint, is
   * not touched). A neighbour that is not on the map, whose text the reader edited by hand, or whose line already says it is left alone.
   */
  async refreshNeighbourPlans(drive: Drive, nodeId: string): Promise<void> {
    const signal = drive.controller.signal;
    if (this.host.dead(drive) || signal.aborted || drive.fatal !== undefined) return;
    const order = effectiveOrder(drive.store.state);
    const at = order.indexOf(nodeId);
    const own = drive.cards.get(nodeId);
    if (at < 0 || !own) return;
    const structure = structureOf(drive, order);
    try {
      const card = await this.host.readCard(own.path);
      const covers = summaryText(parseCardPrompt(card.prompt).covers ?? card.summary ?? "").trim();
      if (!covers) return;
      // The cards whose line describes this one: the previous chapter/section's `next` line and the next one's `previous` line.
      const around = structure.neighboursOf(nodeId);
      const sides = [
        { id: around.previous, key: "next" as const },
        { id: around.next, key: "previous" as const }
      ];
      for (const { id, key } of sides) {
        const info = id === undefined ? undefined : drive.cards.get(id);
        if (!info || this.host.dead(drive) || signal.aborted) continue;
        const raw = await this.host.readCard(info.path);
        if (!mayRewriteRaw(raw.raw)) continue;
        // A `previous` line's sentence is the plan's own (the earlier ideas the card stands on), so it is kept; only a `next` line is rewritten.
        const prompt = (key === "previous" ? retargetNeighbourLine : rewriteNeighbourLine)(
          raw.prompt,
          key,
          { position: neighbourPosition(structure, id as string, nodeId), title: card.title, summary: covers },
          structure.placeOf(id as string)?.kind
        );
        if (prompt === undefined) continue;
        await this.host.updateNoteGuarded(
          info.path,
          { prompt },
          { rejectAiCard: true, expectedContent: raw.raw, authorize: () => !this.host.dead(drive) && !signal.aborted }
        );
      }
    } catch {
      // a neighbour that cannot be read or written keeps its old line; the seam mark already tells the reader to look
    }
  }

  /** Chapters already planned that the program may not rewrite (hand-edited, unknown or kept, no permission): added to `planSkipped`, so a redo that never plans still refreshes them. */
  async collectSkippedPlans(drive: Drive): Promise<void> {
    try {
      for (const nodeId of effectiveOrder(drive.store.state)) {
        const own = drive.cards.get(nodeId);
        if (!own || drive.stages.get(nodeId) === undefined) continue;
        if (!this.host.mayOverwriteCard(drive, nodeId, (await this.host.readCard(own.path)).raw))
          drive.planSkipped.add(nodeId);
      }
    } catch {
      // a chapter that cannot be read is not refreshed
    }
  }

  /**
   * A chapter the plan step left alone keeps its old Prompt, so its `前一張` / `後一張` lines would still describe the neighbours of an
   * earlier order. After a plan step they are rewritten by the program from the current order (the Prompt is not under the chapter's
   * integrity fingerprint, so the reader's text and its state are untouched). A line that already says it, or a chapter without one, is left.
   */
  async refreshSkippedPlans(drive: Drive): Promise<void> {
    const signal = drive.controller.signal;
    if (!drive.planSkipped.size || this.host.dead(drive) || signal.aborted || drive.fatal !== undefined) return;
    const order = effectiveOrder(drive.store.state);
    const structure = structureOf(drive, order);
    try {
      for (const nodeId of [...drive.planSkipped]) {
        const at = order.indexOf(nodeId);
        const own = drive.cards.get(nodeId);
        if (at < 0 || !own) continue;
        for (const { id: otherId, key } of neighbourSides(structure, nodeId)) {
          const other = otherId === undefined ? undefined : drive.cards.get(otherId);
          if (this.host.dead(drive) || signal.aborted) return;
          const raw = await this.host.readCard(own.path);
          if (otherId !== undefined && !other) continue;
          let neighbourLine: NeighbourCard | null = null;
          if (other && otherId !== undefined) {
            const neighbour = await this.host.readCard(other.path);
            neighbourLine = neighbourCardOf(structure, nodeId, otherId, key, neighbour);
          }
          const prompt = (key === "previous" ? retargetNeighbourLine : rewriteNeighbourLine)(
            raw.prompt,
            key,
            neighbourLine,
            structure.placeOf(nodeId)?.kind
          );
          if (prompt === undefined) continue;
          await this.host.updateNoteGuarded(
            own.path,
            { prompt },
            { rejectAiCard: true, expectedContent: raw.raw, authorize: () => !this.host.dead(drive) && !signal.aborted }
          );
        }
      }
    } catch {
      // a chapter that cannot be read or written keeps its old lines; the reader sees its hand-edit box anyway
    }
  }

  /**
   * After chapters were removed ("carry on as before"), the planned chapters' `前一張` / `後一張` lines may still name a removed chapter or
   * an old position. Each such line is pointed at the neighbour in the current order (its own sentence kept when only the position moved);
   * a line that already names it is left. Only those lines change: no role, stage, text or fingerprint is touched, and no AI call is made.
   */
  async refreshAroundRemoved(drive: Drive): Promise<void> {
    const signal = drive.controller.signal;
    if (!drive.store.state.removed?.length || this.host.dead(drive) || signal.aborted || drive.fatal !== undefined)
      return;
    const order = effectiveOrder(drive.store.state);
    // The removed chapters' titles (a title a chapter of the book still has is not one).
    const present = new Set(order.map(id => drive.cards.get(id)?.title.trim() ?? ""));
    const gone = (drive.store.state.removed ?? [])
      .map(id => drive.store.state.chapters?.[id]?.title?.trim() ?? "")
      .filter(title => title && !present.has(title));
    const structure = structureOf(drive, order);
    try {
      for (const nodeId of order) {
        const own = drive.cards.get(nodeId);
        if (!own || drive.stages.get(nodeId) === undefined) continue;
        // The `接入點` line that still names a removed chapter goes (Primary decision: a join that is no longer there).
        const before = await this.host.readCard(own.path);
        // The entry point also goes when the previous line named a removed chapter (the entry paraphrases it, not always by its exact title).
        const oldPrevious = neighbourLineTitle(before.prompt, "previous", structure.placeOf(nodeId)?.kind);
        const previousId = structure.neighboursOf(nodeId).previous;
        const previousGone =
          oldPrevious !== undefined &&
          gone.includes(oldPrevious) &&
          (previousId === undefined || drive.cards.get(previousId)?.title.trim() !== oldPrevious);
        const dropped = previousGone
          ? dropEntryLine(before.prompt)
          : gone.length
            ? dropEntryNaming(before.prompt, gone)
            : undefined;
        if (dropped !== undefined && !this.host.dead(drive) && !signal.aborted)
          await this.host.updateNoteGuarded(
            own.path,
            { prompt: dropped },
            {
              rejectAiCard: true,
              expectedContent: before.raw,
              authorize: () => !this.host.dead(drive) && !signal.aborted
            }
          );
        // A section whose chapter was removed became a chapter: its old `所屬章` line goes.
        if (structure.placeOf(nodeId)?.kind !== "section") {
          const old = await this.host.readCard(own.path);
          const withoutParent = dropParentLine(old.prompt);
          if (withoutParent !== undefined && !this.host.dead(drive) && !signal.aborted)
            await this.host.updateNoteGuarded(
              own.path,
              { prompt: withoutParent },
              {
                rejectAiCard: true,
                expectedContent: old.raw,
                authorize: () => !this.host.dead(drive) && !signal.aborted
              }
            );
        }
        for (const { id: otherId, key } of neighbourSides(structure, nodeId)) {
          if (this.host.dead(drive) || signal.aborted) return;
          const other = otherId === undefined ? undefined : drive.cards.get(otherId);
          if (otherId !== undefined && !other) continue;
          const raw = await this.host.readCard(own.path);
          let neighbourLine: NeighbourCard | null = null;
          if (other && otherId !== undefined) {
            const neighbour = await this.host.readCard(other.path);
            neighbourLine = neighbourCardOf(structure, nodeId, otherId, key, neighbour);
          }
          const prompt = retargetNeighbourLine(raw.prompt, key, neighbourLine, structure.placeOf(nodeId)?.kind);
          if (prompt === undefined) continue;
          await this.host.updateNoteGuarded(
            own.path,
            { prompt },
            { rejectAiCard: true, expectedContent: raw.raw, authorize: () => !this.host.dead(drive) && !signal.aborted }
          );
        }
      }
    } catch {
      // a chapter that cannot be read or written keeps its old lines
    }
  }
}
