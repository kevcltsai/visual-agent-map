import { MarkdownView, View, type App, type TFile, type WorkspaceLeaf } from "obsidian";
import { t } from "../../i18n";
import { LIVING_READER_VIEW, LivingReaderView } from "./living-node-reader";

/**
 * Why the pane is asked to show a card. Only `user` (the card's Note action, the outline, a source link) may unfold the right
 * side panel; `follow` (a selection) changes the pane in place, and a pane the user hid stays hidden.
 */
export type PaneIntent = "follow" | "user";

/**
 * The right-hand topic details pane: the only place that decides what it shows. The plugin shell only forwards requests.
 * It never unfolds the right side panel on its own: `user` unfolds it as the user's action; `revealLeaf` only switches to
 * the pane's tab in an unfolded panel.
 */
export class NodeDetailsSidebar {
  private detailsLeaf: WorkspaceLeaf | null = null;
  private detailsPath: string | null = null;
  /** The card the user opened natively from the reader (「在編輯器開啟」): kept when that card is selected again. */
  private nativePath: string | null = null;
  private revision = 0;
  private pending: Promise<void> = Promise.resolve();

  /** Serialize transitions of the single shared right pane; the newest selection wins. */
  private enqueue<T>(run: () => Promise<T>): Promise<T> {
    const next = this.pending.then(run);
    this.pending = next.then(
      () => {},
      () => {}
    );
    return next;
  }

  constructor(
    private readonly app: () => App,
    private readonly styleLeaf: (leaf: WorkspaceLeaf) => void
  ) {}

  /** A reader whose 「在編輯器開啟」 goes through this pane, so the native editor is known to be the user's. */
  createReader(leaf: WorkspaceLeaf): LivingReaderView {
    return new LivingReaderView(leaf, file => this.openInEditor(leaf, file));
  }

  /** Whether the leaf is still in the workspace: a closed tab (Cmd+W, detach) is not, even if the object lingers. */
  private attached(leaf: WorkspaceLeaf): boolean {
    let found = false;
    this.app().workspace.iterateAllLeaves(item => {
      if (item === leaf) found = true;
    });
    return found;
  }

  /** The right dock's leaves that are this pane: readers (also restored, not yet loaded ones) and node notes. */
  private paneLeaves(): WorkspaceLeaf[] {
    const workspace = this.app().workspace;
    const node = (leaf: WorkspaceLeaf): boolean =>
      leaf.view instanceof MarkdownView &&
      !!leaf.view.file &&
      this.app().metadataCache.getFileCache(leaf.view.file)?.frontmatter?.["agent-map-node"] === true;
    return [
      ...workspace.getLeavesOfType(LIVING_READER_VIEW),
      ...workspace.getLeavesOfType("markdown").filter(node)
    ].filter(leaf => leaf.getRoot() === workspace.rightSplit);
  }

  /**
   * Whether the pane follows the selection: it is open and the user has not hidden it. A pane the user closed (Cmd+W,
   * detach) or whose side panel the user folded stays as it is for every card; the card's Note action (「筆記」) opens it
   * again.
   */
  detailsShown(): boolean {
    const split = this.app().workspace.rightSplit;
    if (split.collapsed) return false;
    return this.paneLeaves().some(leaf => leaf.view.containerEl.isShown());
  }

  /** The right side panel may unfold only for `user` (the user's own action). */
  private async reveal(leaf: WorkspaceLeaf, intent: PaneIntent): Promise<void> {
    const split = this.app().workspace.rightSplit;
    if (split.collapsed) {
      if (intent === "user") split.expand();
      if (split.collapsed) return;
    }
    await this.app().workspace.revealLeaf(leaf);
  }

  /** Shows the card in the pane. `aiCard` comes from the caller's model: the metadata cache can lag behind a write just made. */
  openDetails(file: TFile, intent: PaneIntent = "user", aiCard?: boolean): Promise<void> {
    if (intent === "follow" && !this.detailsShown()) return Promise.resolve();
    const revision = ++this.revision;
    return this.enqueue(async () => {
      if (revision !== this.revision) return;
      await this.openOfficial(file, revision, intent, aiCard);
    });
  }

  /** The reader's 「在編輯器開啟」: the card opens natively in the pane's leaf, as the user's own choice. */
  openInEditor(leaf: WorkspaceLeaf, file: TFile): Promise<void> {
    const revision = ++this.revision;
    return this.enqueue(async () => {
      if (revision !== this.revision) return;
      this.detailsLeaf = leaf;
      await leaf.openFile(file);
      this.detailsPath = file.path;
      this.nativePath = file.path;
    });
  }

  /** Layout ready: a reader restored from workspace.json with no card (or a deleted one) closes instead of staying blank. */
  closeEmptyReaders(): void {
    for (const leaf of this.app().workspace.getLeavesOfType(LIVING_READER_VIEW)) {
      const path: unknown = (leaf.getViewState().state as { file?: unknown } | undefined)?.file;
      if (typeof path === "string" && this.app().vault.getAbstractFileByPath(path)) continue;
      leaf.detach();
      if (this.detailsLeaf === leaf) this.detailsLeaf = null;
    }
  }

  /** A layout change: a pane tab the user closed (Cmd+W, detach) is noticed now, not on the next request. */
  layoutChanged(): void {
    if (this.detailsLeaf && !this.attached(this.detailsLeaf)) this.forget();
  }

  private forget(): void {
    this.detailsLeaf = null;
    this.detailsPath = null;
    this.nativePath = null;
  }

  /** The pane's leaf: the current one, one already in the dock, or (when `create`) a new one. Null for a closed pane. */
  private paneLeaf(create: boolean): WorkspaceLeaf | null {
    const workspace = this.app().workspace;
    const current = this.detailsLeaf;
    if (
      current &&
      (!this.attached(current) ||
        current.getRoot() !== workspace.rightSplit ||
        !(current.view instanceof MarkdownView || current.view instanceof LivingReaderView))
    )
      // Its tab was closed or moved: what it showed is gone with it.
      this.forget();
    if (!this.detailsLeaf) {
      // A pane already in the dock is taken over (a reader or node note restored from workspace.json, or one left by
      // an earlier session), with what it shows, so no second pane is added next to it.
      const adopted = this.paneLeaves().sort(
        (a, b) => a.view.containerEl.getBoundingClientRect().top - b.view.containerEl.getBoundingClientRect().top
      )[0];
      if (adopted?.view instanceof MarkdownView) this.detailsPath = adopted.view.file?.path ?? null;
      this.detailsLeaf = adopted ?? (create ? (workspace.getRightLeaf(false) ?? workspace.getRightLeaf(true)) : null);
    }
    return this.detailsLeaf;
  }

  private async openOfficial(file: TFile, revision: number, intent: PaneIntent, aiCard?: boolean): Promise<void> {
    // Only an explicit request opens a closed pane; a selection leaves it closed.
    const leaf = this.paneLeaf(intent === "user");
    if (!leaf) {
      if (intent === "user") throw new Error(t("ui.unable_to_open_the_right_details_sidebar"));
      return;
    }
    const isAiCard = aiCard ?? this.app().metadataCache.getFileCache(file)?.frontmatter?.["ai-card"] === true;
    const native = leaf.view instanceof MarkdownView && leaf.view.file?.path === file.path;
    if (isAiCard && native && this.nativePath === file.path) {
      // The user opened this card in the native editor (「在編輯器開啟」) and selected it again: keep it so cursor, focus
      // and undo survive. Another card or a closed tab return to the reader.
      return;
    }
    this.nativePath = null;
    if (isAiCard) {
      // An AI card is read through the reader, not as raw Markdown.
      if (!(leaf.view instanceof LivingReaderView))
        await leaf.setViewState({ type: LIVING_READER_VIEW, active: false });
      if (revision !== this.revision || this.detailsLeaf !== leaf) return;
      if (!(leaf.view instanceof LivingReaderView)) throw new Error(t("ui.unable_to_open_the_right_details_sidebar"));
      await leaf.view.showOfficial(file);
    } else await leaf.openFile(file);
    if (revision !== this.revision || this.detailsLeaf !== leaf) return;
    this.detailsPath = file.path;
    this.styleLeaf(leaf);
    await this.reveal(leaf, intent);
  }

  closeStaleDetails(): void {
    this.revision++;
    const closed =
      this.detailsLeaf?.view instanceof LivingReaderView ||
      (this.detailsLeaf?.view instanceof MarkdownView && this.detailsLeaf.view.file?.path === this.detailsPath);
    if (closed) {
      this.detailsLeaf!.detach();
      this.app().workspace.trigger("file-open", null);
      this.app().workspace.trigger("active-leaf-change", this.app().workspace.getActiveViewOfType(View)?.leaf ?? null);
    }
    this.forget();
  }
}
