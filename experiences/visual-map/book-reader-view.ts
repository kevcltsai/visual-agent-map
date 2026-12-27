import { ItemView, setIcon, TFile, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { BuildController, isStaleBuild } from "../sharing/share-build";
import { ShareExporter } from "../sharing/share-exporter";
import { illustratedBookTitle } from "../sharing/share-book";
import { renderHostedEbookHtml } from "../sharing/share-html";
import { ebookViewerUiFor } from "../sharing/share-ebook-text";
import { READER_CHANNEL, readerMessage, type ReaderMemory, type ReaderMessage } from "../sharing/book-reader-page";
import { bookSignature, readBookSource } from "./book-reader-source";
import { BOOK_READER_VIEW } from "./book-reader-open";
import { errorNotice } from "./note-style-picker";

/** This device's place in each book (Obsidian local storage, per vault). */
const MEMORY_SLOT = "vam-book-reader:";
/** A run of edits to the chapters ends in one new page. */
const REFRESH_AFTER_MS = 1200;
/** How long the page may take to say which chapter it shows. */
const ANSWER_MS = 400;

/**
 * 「讀這本書」: the finished book as a book (cover, contents, chapters, next chapter), read in a tab of Obsidian. It is the reader of the
 * shared ebook file, with the book of this moment in it. Nothing can be changed by reading; 「編輯」 opens the note of the chapter on
 * screen in a tab of its own, and what is changed there is in the book when the reader comes back.
 */
export class BookReaderView extends ItemView {
  /** Opening a note never takes the place of the book. */
  navigation = false;
  private mapPath = "";
  private title = "";
  private mapId = "";
  private rootId = "";
  private paths = new Map<string, string>();
  private memory: ReaderMemory = {};
  private frame: HTMLIFrameElement | null = null;
  /** The window of the page this view put there. A page the browser loaded again by itself is another one, and is not listened to. */
  private page: Window | null = null;
  /** The page of the last build, with the place and the theme of this moment. */
  private build: (() => string) | null = null;
  /** What the book took from the map file when it was read. */
  private signature = "";
  private closed = false;
  private stopListening: (() => void) | null = null;
  private readonly builds = new BuildController();
  private stale = false;
  private refreshTimer: number | undefined;
  private asked: ((id: string) => void) | null = null;
  /** The chapter the reader was opened at: the next page starts there instead of at the place left last time. */
  private asksFor: string | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: VisualAgentMapPlugin
  ) {
    super(leaf);
  }
  getViewType(): string {
    return BOOK_READER_VIEW;
  }
  getDisplayText(): string {
    return this.title || t("ui.book_bar_read");
  }
  getIcon(): string {
    return "book-open";
  }
  getState(): Record<string, unknown> {
    return { ...super.getState(), map: this.mapPath };
  }
  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    await super.setState(state, result);
    const { map: path, chapter } = (state ?? {}) as { map?: unknown; chapter?: unknown };
    if (typeof chapter === "string") this.asksFor = chapter;
    if (typeof path !== "string") return;
    if (path === this.mapPath) {
      if (this.asksFor && this.build) this.put(this.build());
      return;
    }
    this.mapPath = path;
    // Not awaited: the tab opens at once. After a restart the vault's files are known only when the layout is ready.
    this.app.workspace.onLayoutReady(() => {
      if (!this.closed) void this.show();
    });
  }
  async onOpen(): Promise<void> {
    this.contentEl.addClass("vam-book-reader");
    const label = t("ui.manage_edit");
    const edit = this.addAction("pencil", label, () => void this.edit());
    edit.addClass("vam-book-reader-edit");
    edit.createSpan({ text: label });
    // The word is on the button: a tooltip with the same word would only cover the book.
    edit.removeAttribute("aria-label");
    // Obsidian can hide every tab's header, and the button with it: the style sheet then shows this one, over the page's corner.
    const corner = this.containerEl.createEl("button", { cls: "vam-book-reader-corner", text: label });
    this.registerDomEvent(corner, "click", () => void this.edit());
    this.listen();
    this.contentEl.onWindowMigrated(() => this.listen());
    const { vault, workspace } = this.app;
    const changed = (path: string): void => {
      if (path === this.mapPath) void this.mapChanged();
      else if ([...this.paths.values()].includes(path)) this.markStale();
    };
    this.registerEvent(vault.on("modify", file => changed(file.path)));
    this.registerEvent(
      vault.on("rename", (file, old) => {
        if (old === this.mapPath) {
          this.mapPath = file.path;
          workspace.requestSaveLayout();
          this.markStale();
        } else changed(old);
      })
    );
    this.registerEvent(workspace.on("css-change", () => this.tell({ type: "theme", dark: this.isDark() })));
    // A hidden tab has no size: getting one is the moment the book is on screen again.
    let hidden = true;
    const shown = new ResizeObserver(() => {
      const wasHidden = hidden;
      hidden = !this.contentEl.clientHeight;
      if (hidden) return;
      if (wasHidden) this.tell({ type: "shown" });
      this.refresh();
    });
    shown.observe(this.contentEl);
    this.register(() => shown.disconnect());
  }
  async onClose(): Promise<void> {
    this.closed = true;
    this.stopListening?.();
    window.clearTimeout(this.refreshTimer);
    this.builds.cancel();
    this.frame = this.page = null;
    this.contentEl.empty();
  }

  /** The page talks to the window its tab is in: a tab moved to a window of its own is heard there. */
  private listen(): void {
    this.stopListening?.();
    const { win } = this.contentEl;
    const hear = (event: MessageEvent): void => {
      if (!this.page || event.source !== this.page) return;
      const message = readerMessage(event.data);
      if (message) this.heard(message);
    };
    win.addEventListener("message", hear);
    this.stopListening = () => win.removeEventListener("message", hear);
  }
  /** The map file is also written when the map is moved or zoomed: only a change to the book itself makes the page again. */
  private async mapChanged(): Promise<void> {
    const map = await this.plugin.repo.readMap(this.mapPath).catch(() => null);
    if (!this.closed && (!map || bookSignature(map) !== this.signature)) this.markStale();
  }
  /** The notes changed: the page is made again while the book is on screen, else when it comes back. */
  private markStale(): void {
    this.stale = true;
    window.clearTimeout(this.refreshTimer);
    this.refreshTimer = window.setTimeout(() => this.refresh(), REFRESH_AFTER_MS);
  }
  private refresh(): void {
    if (this.stale && this.contentEl.isShown()) void this.show();
  }
  private isDark(): boolean {
    return this.contentEl.doc.body.hasClass("theme-dark");
  }

  /** Makes the page from the notes as they are now; the page on screen stays until the new one is there. */
  private async show(): Promise<void> {
    this.stale = false;
    const ticket = this.builds.begin();
    if (!this.frame) this.say(t("ui.book_reader_opening"));
    let exporter: ShareExporter | null = null;
    try {
      const book = await readBookSource(this.app, this.plugin.repo, this.mapPath);
      if (!ticket.isCurrent()) return;
      if (!book) throw new Error("no book on the map");
      const { signature } = book;
      const { language } = this.plugin.settings;
      exporter = new ShareExporter(this.app, book.source, {
        vamVersion: this.plugin.manifest.version || "0.0.0",
        language,
        ownReading: true
      });
      await exporter.ensureRendered(ticket, () => undefined);
      await exporter.ensureImages(ticket, () => undefined);
      await this.sized();
      if (this.closed || !ticket.isCurrent()) return;
      const { map } = book.source;
      this.signature = signature;
      if (map.id !== this.mapId) {
        this.mapId = map.id;
        this.memory = this.remembered(map.id);
      }
      this.rootId = book.rootId;
      this.paths = new Map(map.nodes.map(node => [node.id, node.path]));
      const ui = ebookViewerUiFor(language);
      const payload = exporter.ownReading();
      this.build = () =>
        renderHostedEbookHtml(
          payload,
          { ...ui, endMatterDesc: ui.notesAndSources },
          { memory: this.startingPlace(), dark: this.isDark() }
        );
      this.setTitle(illustratedBookTitle(book.source) || map.title);
      this.put(this.build());
    } catch (error) {
      if (isStaleBuild(error) || !ticket.isCurrent()) return;
      this.plugin.logs.appendLog("warn", `Book reader: ${error instanceof Error ? error.message : String(error)}`);
      this.frame = this.page = null;
      this.say(t("ui.book_reader_failed"), () => void this.show());
    } finally {
      exporter?.dispose();
    }
  }
  private startingPlace(): ReaderMemory {
    if (this.asksFor) {
      const { page: _page, ...rest } = this.memory;
      this.memory = { ...rest, pos: this.asksFor };
      this.asksFor = null;
    }
    return this.memory;
  }
  /** The page is cut to the size of the tab: a tab still hidden waits until it is shown. */
  private sized(): Promise<void> {
    if (this.contentEl.clientHeight) return Promise.resolve();
    return new Promise(resolve => {
      const watch = new ResizeObserver(() => {
        if (!this.contentEl.clientHeight) return;
        watch.disconnect();
        resolve();
      });
      watch.observe(this.contentEl);
      this.register(() => {
        this.closed = true;
        watch.disconnect();
        resolve();
      });
    });
  }
  /** The page runs alone: scripts yes, but no access to Obsidian, the vault or this window. Links open in the browser. */
  private put(html: string): void {
    const frame = this.contentEl.createEl("iframe", { cls: "vam-book-reader-page" });
    frame.setAttr("sandbox", "allow-scripts allow-popups allow-popups-to-escape-sandbox allow-downloads");
    frame.setAttr("title", this.title);
    frame.addEventListener("load", () => {
      if (frame !== this.frame) return;
      // A tab moved to another place loads its page again as it was first made: it is replaced by one with the place of now.
      if (frame.hasClass("is-ready")) {
        if (this.build) this.put(this.build());
        return;
      }
      for (const other of Array.from(this.contentEl.children)) if (other !== frame) other.remove();
      frame.addClass("is-ready");
      // A tab moved before its page was there: this is the window the page got at last.
      this.page = frame.contentWindow;
      const { activeElement, body } = this.contentEl.doc;
      const free = !activeElement || activeElement === body || this.containerEl.contains(activeElement);
      if (free && this.app.workspace.getActiveViewOfType(BookReaderView) === this) frame.focus();
    });
    frame.srcdoc = html;
    this.frame = frame;
    this.page = frame.contentWindow;
  }
  private say(text: string, again?: () => void): void {
    this.contentEl.empty();
    const box = this.contentEl.createDiv({ cls: "vam-book-reader-say", attr: { role: "status" } });
    // Waiting needs no words on screen: they are for a screen reader, the eye sees the mark turn.
    if (again) box.createEl("p", { text });
    else setIcon(box.createDiv({ cls: "vam-book-reader-wait", attr: { "aria-label": text, role: "img" } }), "loader-2");
    if (again) box.createEl("button", { text: t("ui.try_again") }).addEventListener("click", again);
  }
  private setTitle(title: string): void {
    if (title === this.title) return;
    this.title = title;
    // The tab's label and the header have no public way to be refreshed.
    this.containerEl.querySelector(".view-header-title")?.setText(title);
    (this.leaf as { updateHeader?: () => void }).updateHeader?.();
  }

  private tell(message: object): void {
    this.page?.postMessage({ channel: READER_CHANNEL, ...message }, "*");
  }
  private heard(message: ReaderMessage): void {
    if (message.type === "keep") {
      this.memory[message.key] = message.value;
      this.app.saveLocalStorage(MEMORY_SLOT + this.mapId, this.memory);
    } else if (message.type === "where") this.asked?.(message.id);
    else {
      const { key, code, meta: metaKey, ctrl: ctrlKey, shift: shiftKey } = message;
      const init = { key, code, metaKey, ctrlKey, shiftKey, bubbles: true, cancelable: true };
      this.containerEl.dispatchEvent(new KeyboardEvent("keydown", init));
    }
  }
  private remembered(mapId: string): ReaderMemory {
    const saved: unknown = this.app.loadLocalStorage(MEMORY_SLOT + mapId);
    if (!saved || typeof saved !== "object") return {};
    return Object.fromEntries(
      Object.entries(saved).filter((entry): entry is [string, string] => typeof entry[1] === "string")
    );
  }

  /** The chapter on screen: "" on the cover, or when the page does not answer. */
  private where(): Promise<string> {
    return new Promise(resolve => {
      const timer = window.setTimeout(() => this.asked?.(""), ANSWER_MS);
      this.asked = id => {
        window.clearTimeout(timer);
        this.asked = null;
        resolve(id);
      };
      this.tell({ type: "where" });
    });
  }
  /** Opens the note of the chapter on screen, ready to be edited, in a tab beside the book. */
  async edit(): Promise<void> {
    const id = await this.where();
    const path = this.paths.get(id) ?? this.paths.get(this.rootId) ?? "";
    const file = this.app.vault.getAbstractFileByPath(path);
    try {
      if (!(file instanceof TFile))
        throw new Error(t("ui.the_file_was_moved_or_deleted_you_can_remove_this_node_from"));
      const { workspace } = this.app;
      const open = workspace
        .getLeavesOfType("markdown")
        .find(leaf => (leaf.getViewState().state as { file?: unknown } | undefined)?.file === file.path);
      const leaf = open ?? workspace.getLeaf("tab");
      await leaf.openFile(file, { state: { mode: "source" } });
      await workspace.revealLeaf(leaf);
    } catch (error) {
      errorNotice(error);
    }
  }
}

export function registerBookReader(plugin: VisualAgentMapPlugin): void {
  plugin.registerView(BOOK_READER_VIEW, leaf => new BookReaderView(leaf, plugin));
}
