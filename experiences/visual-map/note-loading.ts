import { type App, Notice, TFile } from "obsidian";
import { isFolderCopy } from "../../core/folder-copy";
import type VisualAgentMapPlugin from "../../main";
import { t } from "../../i18n";
import { type MapNode } from "../../map-model";
import { type MapChatPanel } from "./map-chat";
import { errorNotice } from "./note-style-picker";
import { MapSession } from "./session/map-session";

/** The state of one map open that reads notes one by one (see NoteLoading.noteLoad). */
export interface NoteLoadState {
  epoch: number;
  read: number;
  total: number;
  framed: boolean;
  pending: Set<string>;
  frameTimer: number | null;
  raf: number | null;
  isCurrent: () => boolean;
}
/** Topics and the cards right below them: what the whole map says in 「閱讀」. */
export function topCards(nodes: readonly MapNode[]): Set<string> {
  const topics = new Set(nodes.flatMap(node => (node.parentId ? [] : [node.id])));
  return new Set(nodes.flatMap(node => (!node.parentId || topics.has(node.parentId) ? [node.id] : [])));
}
/** The order the notes of a map are read in: the top of each tree first, as positions in `nodes`. */
export function readOrder(nodes: readonly MapNode[]): number[] {
  const top = topCards(nodes);
  const places = nodes.map((_, index) => index);
  return [...places.filter(index => top.has(nodes[index].id)), ...places.filter(index => !top.has(nodes[index].id))];
}
/** How long a map open reads before the cards are drawn ahead of their notes. */
const FRAME_DELAY_MS = 150;
/** How long a tab may stay empty before it says that the maps are being read. */
const OPENING_DELAY_MS = 400;
/** 「閱讀」 gives a card the room its conclusion takes, so its first frame waits for the top cards, this many times the delay at most. */
const FRAME_WAITS = 6;

export interface NoteLoadingHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  app(): App;
  chat(): MapChatPanel | null;
  contentEl(): HTMLElement;
  closed(): boolean;
}

/** While a map open reads its notes one by one: what counts as loading, the locked controls and the "N / M" line. */
export class NoteLoading {
  /**
   * Set while opening a map reads its notes one by one: the cards are drawn from the map file alone, a card whose note is not
   * read yet shows grey bars, and nothing is written. null in every other moment (including the fast open that paints once).
   */
  noteLoad: NoteLoadState | null = null;
  private loadStatusEl: HTMLElement | null = null;

  constructor(private readonly host: NoteLoadingHost) {}
  private get notes() {
    return this.host.session().notes;
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get chat(): MapChatPanel | null {
    return this.host.chat();
  }
  private get contentEl(): HTMLElement {
    return this.host.contentEl();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private opening = 0;
  private openingTimer = 0;
  private openingLine: HTMLElement | null = null;
  /**
   * Runs `work`, which ends with a map on this tab. Before the first one VAM reads every map of the vault, which takes long on a slow
   * disk: a tab that is still empty then says so. The line goes with the first thing drawn, or when the last `work` ends.
   */
  async whileOpening<T>(work: () => Promise<T>): Promise<T> {
    if (!this.opening++)
      this.openingTimer = window.setTimeout(() => {
        if (this.closed || this.contentEl.children?.length !== 0) return;
        this.openingLine = this.contentEl.createDiv({
          cls: "vam-map-load-status",
          text: t("ui.map_search_all_loading")
        });
        this.openingLine.setAttr("role", "status");
      }, OPENING_DELAY_MS);
    try {
      return await work();
    } finally {
      if (!--this.opening) {
        window.clearTimeout(this.openingTimer);
        this.openingLine?.remove();
        this.openingLine = null;
      }
    }
  }
  private drawn: (() => void)[] = [];
  /**
   * Waits for `open`, but while Obsidian itself starts only until the cards are drawn: it shows a picture of the last time, on which
   * nothing can be pressed, until every tab in sight says it is there. The cards' notes are read on meanwhile.
   */
  async shown(open: Promise<void>): Promise<void> {
    if (this.host.app()?.workspace?.layoutReady !== false) return open;
    let early = false;
    const drawn = new Promise<void>(done => {
      this.drawn.push(() => {
        early = true;
        done();
      });
    });
    // Nobody waits for it any more by then.
    open.catch(error => early && errorNotice(error));
    await Promise.race([open, drawn]);
  }
  /** True while this map is a Finder copy of another map's folder: its cards are that map's notes, so nothing may be written. */
  copyLocked = false;
  /**
   * A map folder copied in Finder shares its cards' notes with the original: it opens view only, with a notice that points to
   * Duplicate. Sets `copyLocked` (only if `isCurrent` still holds) and returns it; a repository that cannot list maps locks nothing.
   */
  refreshCopyLock(path: string, isCurrent: () => boolean): Promise<boolean> {
    const locked = this.findCopyLock(path, isCurrent);
    // Awaited by the open only after the cards were read, which may fail first.
    locked.catch(() => {});
    return locked;
  }
  private async findCopyLock(path: string, isCurrent: () => boolean): Promise<boolean> {
    const repo = this.plugin.repo;
    const maps = (await repo.readableMaps?.())?.map(item => ({ path: item.file.path, map: item.map })) ?? [];
    const locked = isFolderCopy(maps, path, card => !!this.host.app().vault.getAbstractFileByPath(card));
    if (!isCurrent()) return locked;
    // A window that opens a default map first and the asked-for one right after must not flash this notice over the wrong map.
    if (locked && !this.copyLocked)
      window.setTimeout(() => {
        if (this.copyLocked && this.host.session().path === path) new Notice(t("ui.map_folder_copy_read_only"));
      }, 800);
    this.copyLocked = locked;
    return locked;
  }
  /** True while nothing may be written: the notes are read one by one, or the map is a read-only copy (`copyLocked`). */
  notesLoading(): boolean {
    return !!this.noteLoad || this.copyLocked;
  }
  /** A card whose note is not read yet, or a note left at "running" by a closed Obsidian that nobody runs (recovery has not run yet). */
  cardLoading(node: MapNode): boolean {
    if (!this.noteLoad) return false;
    const note = this.notes.get(node.id);
    return !note || (note.status === "running" && !this.plugin.topicRuns.noteRuns.holds(node.path, "alive"));
  }
  /** The title shown before the note is read: first level-1 heading, else frontmatter title, else the file name (as the note's own title is chosen). */
  preReadTitle(node: MapNode): string {
    const base = node.path.split("/").pop()?.replace(/\.md$/i, "") || node.path;
    try {
      const file = this.host.app().vault.getAbstractFileByPath(node.path);
      if (!(file instanceof TFile)) return base;
      const cache = this.host.app().metadataCache.getFileCache(file);
      const heading = cache?.headings?.find(item => item.level === 1)?.heading?.trim();
      const fmTitle: unknown = cache?.frontmatter?.title;
      return heading || (typeof fmTitle === "string" && fmTitle.trim() ? fmTitle.trim() : base);
    } catch {
      return base;
    }
  }
  /** Draws the cards before all notes are read, when the read takes long enough to notice. */
  drawEarly(load: NoteLoadState, nodes: readonly MapNode[], draw: () => void): void {
    const { mapView, readingLook } = this.plugin.settings ?? {};
    const top = mapView !== "all" && readingLook !== "tabs" ? topCards(nodes).size : 0;
    const wait = (left: number): void => {
      load.frameTimer = window.setTimeout(() => {
        load.frameTimer = null;
        if (this.noteLoad !== load || !load.isCurrent()) return;
        if (left > 1 && load.read < top) return wait(left - 1);
        load.framed = true;
        draw();
        for (const done of this.drawn.splice(0)) done();
      }, FRAME_DELAY_MS);
    };
    wait(FRAME_WAITS);
  }
  /** Stops the loading state of `load` (or of whatever is current): its delayed frame and its next batch never run. */
  endNoteLoad(load: unknown = this.noteLoad): void {
    const current = this.noteLoad;
    if (!current || current !== load) return;
    if (current.frameTimer !== null) window.clearTimeout(current.frameTimer);
    if (current.raf !== null) window.cancelAnimationFrame(current.raf);
    this.noteLoad = null;
    this.removeLoadStatus();
    // A plan waiting for Apply was greyed "notes still loading": redraw it now that they are loaded.
    this.chat?.refreshPlan();
  }
  /** Reading: only look and move (pan, zoom, drag a card, select) are left; every button but the map switcher and the zoom row is off. */
  lockWhileLoading(): void {
    if (!this.noteLoad) return;
    const keep = [
      ".vam-map-chat",
      ".vam-map-title-button",
      ".vam-map-switch-button",
      ".vam-new-map",
      ".vam-zoom-controls",
      // A card's ⋯ opens while reading: every row that writes is greyed with the reason (decision #35).
      ".vam-card-tool-more"
    ].join(", ");
    const lock = (host: ParentNode | null | undefined): void => {
      for (const button of Array.from(host?.querySelectorAll?.<HTMLButtonElement>("button") ?? []))
        if (!button.closest?.(keep) || button.classList?.contains("vam-layout-button")) button.disabled = true;
    };
    lock(this.contentEl);
    this.contentEl.addClass?.("is-notes-loading");
    this.syncLoadStatus();
  }
  /** The small "N / M" line at the bottom left while notes are read and the cards are drawn; it is recreated after a repaint. */
  syncLoadStatus(): void {
    const load = this.noteLoad;
    if (!load?.framed || this.closed) {
      this.removeLoadStatus();
      return;
    }
    let el = this.loadStatusEl;
    if (!el?.isConnected) {
      const host = this.contentEl.querySelector?.<HTMLElement>(".vam-canvas") ?? this.contentEl;
      el = host.createDiv({ cls: "vam-map-load-status" });
      el.setAttr("role", "status");
      this.loadStatusEl = el;
    }
    // All cards are read, but not yet all other maps, without which nobody knows whether this one may be written to.
    if (load.read >= load.total) el.setText(t("ui.map_search_all_loading"));
    else el.setText(t("ui.map_notes_loading_0_1", load.read, load.total));
    this.liftLoadStatus(el);
  }
  /** The help buttons and, on a narrow canvas, the zoom controls stand where the line is: it then sits just above them. */
  private liftLoadStatus(el: HTMLElement): void {
    // Measured at the bottom, so a lifted line is put down first (else it would flip back and forth).
    el.removeClass?.("is-lifted");
    const own = el.getBoundingClientRect?.();
    let lift = 0;
    for (const at of [".vam-zoom-controls", ".vam-map-legend"]) {
      const box = this.contentEl.querySelector?.<HTMLElement>(at)?.getBoundingClientRect?.();
      if (!own || !box || own.left >= box.right || own.right <= box.left) continue;
      if (own.top < box.bottom && own.bottom > box.top) lift = Math.max(lift, Math.ceil(own.bottom - box.top) + 4);
    }
    el.toggleClass?.("is-lifted", lift > 0);
    el.style?.setProperty?.("--vam-load-lift", `${lift}px`);
  }
  removeLoadStatus(): void {
    this.loadStatusEl?.remove();
    this.loadStatusEl = null;
  }
}
