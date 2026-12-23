import { Notice } from "obsidian";
import { bookScopeRoot } from "../../core/book-tree";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { lengthSummary, type LengthSummary } from "../../core/book-pipeline/length-summary";
import { bookStructure, type BookStructure } from "../../core/book-pipeline/structure";
import { strikeAdded } from "../../core/book-pipeline/machine";
import { effectiveSettings } from "../../core/book-pipeline/settings";
import { parseBookPlanDecisions } from "../../core/book-pipeline/plan-text";
import { effectiveOrder, readBookPipeline, type BookPipelineData } from "../../core/book-pipeline/model";
import { bookRefusalText, type BookBarActions } from "./book-pipeline-ui";
import { RunAvailability } from "./run-availability";
import { MapSession } from "./session/map-session";

/** What the book bar's structure and length blocks need from the map view. */
export interface BookStructurePanelHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  runAvailability(): RunAvailability;
  closed(): boolean;
  render(): void;
  contentEl(): HTMLElement;
  /** Which button of the bar takes the keyboard after the next paint. */
  focusBar(key: "length-toggle" | "structure-toggle" | "structure-undo"): void;
}

/** The book's structure and the plan gate's length numbers on the book bar: their reads, folds and undo, kept in memory. */
export class BookStructurePanel {
  constructor(private readonly host: BookStructurePanelHost) {}
  private get session(): MapSession {
    return this.host.session();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  /** The book's structure over the cards the run works on (the root is the preface); undefined without a single root. */
  /** The structure of the current run's cards, or undefined (no book run, an unreadable one, or no single root). */
  bookStructureNow(): BookStructure | undefined {
    if (!this.session.map || !this.runAvailability.hasBookPipeline()) return undefined;
    const read = readBookPipeline(this.session.map);
    return read.kind === "usable" ? this.bookStructureOf(effectiveOrder(read.data)) : undefined;
  }
  bookStructureOf(order: readonly string[]): BookStructure | undefined {
    const map = this.session.map;
    const root = map ? bookScopeRoot(map.nodes) : undefined;
    if (!map || !root) return undefined;
    const parents = new Map(map.nodes.map(node => [node.id, node.parentId]));
    return bookStructure(order, id => parents.get(id), root.id);
  }
  /** After an undo: which of the remaining undo buttons takes the keyboard (the one at the place of the pressed row); -1 means "start writing". */
  bookStructureFocusAt = -1;
  /** The structure list's fold (memory only: every open of the view starts folded). */
  bookStructureFold(mapId: string, key: string): { expanded: boolean; toggle: () => void } {
    const id = `${mapId}\n${key}`;
    return {
      expanded: this.bookStructureExpanded === id,
      toggle: () => {
        this.bookStructureExpanded = this.bookStructureExpanded === id ? null : id;
        this.host.focusBar("structure-toggle");
        if (!this.closed) this.host.render();
      }
    };
  }
  /**
   * The plan gate's length numbers: `lengthSummary` of the saved run with the map's parents and the owner's own chapter length (read from
   * the root note once per run and round; until it is read the block is not drawn, so a number is never shown that the run would not use).
   */
  bookLengthSummaryFor(data: BookPipelineData): LengthSummary | undefined {
    const map = this.session.map;
    const root = map ? bookScopeRoot(map.nodes) : undefined;
    if (!map || !root || !data.lengthPlan || data.phase !== "gate1" || !data.planReview) return undefined;
    const key = `${this.session.path}|${root.path}|${data.runId}|${data.lengthPlan.round}`;
    if (this.bookOwnerLength?.key !== key) {
      if (this.bookOwnerLengthLoading !== key) this.loadBookOwnerLength(key, root.path);
      return undefined;
    }
    const parents = new Map(map.nodes.map(node => [node.id, node.parentId]));
    return lengthSummary(data, id => parents.get(id), this.bookOwnerLength.value);
  }
  /**
   * Reads the owner's chapter length from the root note and draws again when it arrives. A failed read still lets the block be drawn
   * (without the owner's limit). A newer read (`bookOwnerLengthGen`) or a dropped cache makes an older answer void.
   */
  private loadBookOwnerLength(key: string, rootPath: string): void {
    const gen = ++this.bookOwnerLengthGen;
    this.bookOwnerLengthLoading = key;
    const settle = (value: string | undefined): void => {
      if (gen === this.bookOwnerLengthGen) this.bookOwnerLength = { key, value };
    };
    void this.plugin
      .readBookCardForChat(rootPath)
      .then(card => settle(effectiveSettings(card.settings, parseBookPlanDecisions(card.raw)).length))
      .catch(() => settle(undefined))
      .finally(() => {
        if (gen !== this.bookOwnerLengthGen) return;
        this.bookOwnerLengthLoading = null;
        if (!this.closed) this.host.render();
      });
  }
  /** The map or the run it was read for is gone: the next draw reads again. */
  dropBookOwnerLength(): void {
    this.bookOwnerLengthGen++;
    this.bookOwnerLength = null;
    this.bookOwnerLengthLoading = null;
  }
  /** The root note was saved: the owner's chapter length may have changed. The old number stays on screen until the new one is read. */
  refreshBookOwnerLength(path: string): void {
    const key = this.bookOwnerLengthLoading ?? this.bookOwnerLength?.key;
    const root = this.session.map ? bookScopeRoot(this.session.map.nodes) : undefined;
    if (key !== undefined && root?.path === path) this.loadBookOwnerLength(key, path);
  }
  private bookOwnerLength: { key: string; value: string | undefined } | null = null;
  private bookOwnerLengthLoading: string | null = null;
  private bookOwnerLengthGen = 0;
  /** The length block's fold (memory only: every open starts folded). */
  private bookLengthExpanded = false;
  bookLengthControl(): NonNullable<BookBarActions["length"]> {
    return {
      expanded: this.bookLengthExpanded,
      toggle: () => {
        this.bookLengthExpanded = !this.bookLengthExpanded;
        this.host.focusBar("length-toggle");
        if (!this.closed) this.host.render();
      }
    };
  }
  /** The structure list opened with "show" (memory only: every open of the view starts folded). */
  private bookStructureExpanded: string | null = null;
  /** The structure list's undo: the buttons wait while it runs; a failure leaves one line (the runner has put the map back as it was). */
  bookStructureUndo: "busy" | "failed" | undefined;
  async undoBookStructure(path: string, ids: string[] | "all"): Promise<void> {
    if (this.bookStructureUndo === "busy") return;
    const buttons = Array.from(
      this.host.contentEl().querySelectorAll<HTMLElement>(".vam-book-structure-row, .vam-book-length-row")
    );
    // The keyboard goes to the undo button now at the pressed row's place (the next one), or to "start writing" when none is left.
    this.bookStructureFocusAt =
      ids === "all"
        ? -1
        : buttons.filter(r => !r.classList.contains("is-undone")).findIndex(r => ids.includes(r.dataset.op ?? ""));
    this.bookStructureUndo = "busy";
    this.host.render();
    let failed = false;
    try {
      await this.plugin.undoBookStructure(path, ids);
    } catch (error) {
      failed = true;
      new Notice(this.structureUndoRefusalText(error));
    }
    this.bookStructureUndo = failed ? "failed" : undefined;
    if (!this.closed) {
      this.host.focusBar("structure-undo");
      this.host.render();
    }
  }
  /** The one stop's ✕ and its undo: only a mark; the chapter leaves the book when the writing goes on. */
  async strikeAdded(path: string, opId: string, on: boolean): Promise<void> {
    const { plugin } = this;
    await plugin.mutate(async () => {
      await plugin.repo.updateMap(path, map => {
        const read = readBookPipeline(map);
        if (read.kind === "usable") map.bookPipeline = strikeAdded(read.data, opId, on);
      });
    });
  }
  /** An undo that was refused or failed: a plain sentence (nothing was changed). */
  private structureUndoRefusalText(error: unknown): string {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === "missing") return t("ui.book_struct_refused_missing");
    if (code === "stale") return t("ui.book_struct_refused_stale");
    return bookRefusalText(error);
  }
}
