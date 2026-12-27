import { type MapSession } from "./session/map-session";
import { type WorkspaceLeaf, setIcon, type App } from "obsidian";
import { type SelectTools } from "./select-tools";
import { type MapFiles } from "./map-files";
import { type HeaderLayout, type MapActionItem } from "./header-layout";
import { type UiParts } from "./ui-parts";
import { type MapSearchControl } from "./map-search-control";
import { type MapQueue } from "./map-queue";
import { type HistoryTravel } from "./history-travel";
import { type BookStart } from "./book-start";
import { type MapExport } from "./map-export-control";
import { type ResearchBar } from "./research-bar";
import { type MapDocument } from "../../map-model";
import { t } from "../../i18n";

export interface HeaderBarHost {
  session(): MapSession;
  app(): App;
  leaf(): WorkspaceLeaf;
  contentEl(): HTMLElement;
  selectTools(): SelectTools;
  mapFiles(): MapFiles;
  headerLayout(): HeaderLayout;
  uiParts(): UiParts;
  mapFind(): MapSearchControl;
  mapQueue(): MapQueue;
  historyTravel(): HistoryTravel;
  bookStart(): BookStart;
  mapExport(): MapExport;
  researchBar(): ResearchBar;
  openMapActions(event?: MouseEvent, extra?: MapActionItem[]): void;
}

/** The buttons of the view's header and map tools (header-bar.ts). */
export class HeaderBar {
  constructor(private readonly host: HeaderBarHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get history(): MapSession["history"] {
    return this.host.session().history;
  }
  private get app(): App {
    return this.host.app();
  }
  private get leaf(): WorkspaceLeaf {
    return this.host.leaf();
  }
  private get contentEl(): HTMLElement {
    return this.host.contentEl();
  }
  private get selectTools(): SelectTools {
    return this.host.selectTools();
  }
  private get mapFiles(): MapFiles {
    return this.host.mapFiles();
  }
  private get headerLayout(): HeaderLayout {
    return this.host.headerLayout();
  }
  private get uiParts(): UiParts {
    return this.host.uiParts();
  }
  private get mapFind(): MapSearchControl {
    return this.host.mapFind();
  }
  private get mapQueue(): MapQueue {
    return this.host.mapQueue();
  }
  private get historyTravel(): HistoryTravel {
    return this.host.historyTravel();
  }
  private get bookStart(): BookStart {
    return this.host.bookStart();
  }
  private get mapExport(): MapExport {
    return this.host.mapExport();
  }
  private get researchBar(): ResearchBar {
    return this.host.researchBar();
  }
  private openMapActions(event?: MouseEvent, extra?: MapActionItem[]): void {
    this.host.openMapActions(event, extra);
  }
  /**
   * The floating tools over the canvas: once the map has topics, one faint "Select several topics" icon that opens into its
   * label on hover or keyboard focus (and stays open while selecting). Adding a topic is not here: the card "+", the context
   * menus, the keys and the command palette do it, and an empty map has its own button (emptyMap.fillEmptyMap). An empty map has nothing
   * to select, so the control is left out rather than disabled. An AIM map has none.
   */
  renderMapTools(tools: HTMLElement): void {
    if (!this.map || this.map.aim) return;
    this.selectTools.renderSelectTool(tools);
  }
  /**
   * This map's data sources stay at the top left, right after the title, in every pane width (the owner, 2026-12-26). The tools
   * at the right end fold away in a narrow pane; this one must not go there.
   */
  renderBesideTitle(toolbar: HTMLElement): void {
    this.headerLayout.renderHeaderSources(toolbar);
    this.renderNewMapButton(toolbar);
    this.mapExport.asNotes.renderTold(toolbar);
  }
  /** Adding a map sits beside the title, one click away; a narrow pane keeps only the plus (the label stays as the tooltip). */
  renderNewMapButton(toolbar: HTMLElement): void {
    const button = toolbar.createEl("button", { cls: "vam-new-map-button" });
    button.setAttr("aria-label", t("ui.new_map"));
    setIcon(button.createSpan("vam-new-map-icon"), "plus");
    button.createSpan({ text: t("ui.new_map"), cls: "vam-new-map-label" });
    button.addEventListener("click", () => this.mapFiles.openNewMindMapModal());
  }
  /**
   * The right end of the header holds the tools for the whole map: search, undo, redo, book, share, run all, ⋯ and the reader
   * toggle. Undo and redo stay where they were (they are how a mistake is taken back). A narrow pane (is-header-narrow) shows
   * only the title, the data sources, undo and ⋯; the rest (`vam-header-wide`) moves to the top of ⋯.
   */
  renderHeaderActions(headerActions: HTMLElement): void {
    this.uiParts
      .iconButton(headerActions, "search", t("ui.command_map_search"), () => this.mapFind.openMapSearch())
      .addClass("vam-header-wide", "vam-header-fold");
    const undo = this.uiParts.iconButton(headerActions, "undo-2", t("ui.undo"), () =>
      this.mapQueue.enqueue(() => this.historyTravel.travel(false))
    );
    undo.disabled = !this.history.canUndo;
    undo.dataset.history = "undo";
    if (!this.map?.aim) this.historyTravel.renderRecentlyRemoved(headerActions);
    const redo = this.uiParts.iconButton(headerActions, "redo-2", t("ui.redo"), () =>
      this.mapQueue.enqueue(() => this.historyTravel.travel(true))
    );
    redo.disabled = !this.history.canRedo;
    redo.dataset.history = "redo";
    redo.addClass("vam-header-wide", "vam-header-fold");
    this.historyTravel.updateHistoryButtons();
    const bookButton = headerActions.createEl("button", { cls: "mod-cta vam-book-button", text: t("ui.book_button") });
    bookButton.addClass("vam-header-wide");
    bookButton.setAttr("title", t("ui.book_button_title"));
    bookButton.addEventListener("click", () => void this.bookStart.startBookPipelineFromUi());
    this.mapExport.addExportButton(headerActions).addClass("vam-header-wide");
    this.researchBar.renderResearchAllButton(headerActions);
    this.uiParts
      .iconButton(headerActions, "more-vertical", t("ui.more_mind_map_actions"), event =>
        this.openMapActions(
          event,
          this.headerLayout.headerNarrow()
            ? this.headerLayout.narrowHeaderItems(headerActions, event)
            : this.headerLayout.foldedHeaderItems(headerActions)
        )
      )
      .addClass("vam-map-actions-button");
    this.renderReaderToggle(headerActions);
  }
  /**
   * The tools on an old AIM map (AIM was removed): the select tool only, no goal or sources control. A separate method so
   * renderMapTools keeps its AIM guard (a source-text test pins that guard).
   */
  renderHiddenAimMapTools(tools: HTMLElement): void {
    if (!this.map) return;
    this.selectTools.renderSelectTool(tools);
    // No goal control: goal grading is off for an AIM map (see renderMapTools).
  }
  /** The reader toggle folds and unfolds Obsidian's right sidebar (its width stays Obsidian's); a popout window has none. */
  private renderReaderToggle(parent: HTMLElement): void {
    const workspace = this.app.workspace;
    const split = workspace?.rightSplit;
    if (!split || this.leaf?.getRoot?.() !== workspace.rootSplit) return;
    const button = this.uiParts.iconButton(parent, "panel-right", t("ui.reader_toggle"), () => {
      if (split.collapsed) split.expand();
      else split.collapse();
      this.syncReaderToggle();
    });
    button.addClass("vam-reader-toggle", "vam-header-wide");
    this.syncReaderToggle();
  }
  /** aria-pressed follows the right sidebar: after a press, and when it is folded elsewhere (layout change, resize). */
  syncReaderToggle(): void {
    const button = this.contentEl?.querySelector?.<HTMLButtonElement>(".vam-reader-toggle");
    const split = this.app.workspace?.rightSplit;
    if (button && split) button.setAttr("aria-pressed", String(!split.collapsed));
  }
}
