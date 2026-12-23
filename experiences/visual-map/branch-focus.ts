import { descendants } from "../../map-graph";
import { t } from "../../i18n";
import { type MapDocument, type MapNode } from "../../map-model";
import { type MapCanvas } from "./map-canvas";
import { type PresentationState } from "./presentation-mode";
import { MapSession } from "./session/map-session";
import { type SelectionSnapshot, type TopicSelection } from "./topic-selection";
import { type UiParts } from "./ui-parts";

export interface BranchFocusHost {
  session(): MapSession;
  closed(): boolean;
  presentation(): PresentationState | null;
  selection(): TopicSelection;
  mapCanvas(): MapCanvas;
  uiParts(): UiParts;
  render(): void;
  fitCards(ids: Set<string>): void;
  /** The map's own camera while 閱讀模式 has its own (levels/level-view.ts). */
  levelViewport(): { x: number; y: number; zoom: number } | null;
  mapNodeById(id: string | undefined): MapNode | undefined;
}

/** Shows one branch alone (view-only), and focus mode, which hides the header and the canvas controls. */
export class BranchFocus {
  /** Focus mode: the header and the canvas controls are hidden, one exit button stays; Esc or that button ends it. */
  focusMode = false;
  /** One branch shown alone (view-only): what to put back on leaving. Never written to Map.md. */
  branchFocus: {
    id: string;
    viewport: { x: number; y: number; zoom: number };
    selection: SelectionSnapshot;
    scroll: { left: number; top: number };
  } | null = null;

  constructor(private readonly host: BranchFocusHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get notes() {
    return this.host.session().notes;
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get presentation(): PresentationState | null {
    return this.host.presentation();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get uiParts(): UiParts {
    return this.host.uiParts();
  }
  private render(): void {
    this.host.render();
  }
  private fitCards(ids: Set<string>): void {
    this.host.fitCards(ids);
  }
  private mapNodeById(id: string | undefined): MapNode | undefined {
    return this.host.mapNodeById(id);
  }
  /** The camera Map.md keeps while a view-only one shows (one branch alone, 閱讀模式); null when the map's own shows. */
  get keptViewport(): { x: number; y: number; zoom: number } | null {
    return this.branchFocus?.viewport ?? this.host.levelViewport();
  }
  /** Shows only `id` and its branch (by its own collapsed flags). Viewport, selection and scroll come back on leaving; nothing is written. */
  enterBranchFocus(id: string): boolean {
    if (!this.map || this.closed || this.presentation || !this.map.nodes.some(node => node.id === id)) return false;
    const branch = new Set([id, ...descendants(this.map.nodes, id)]);
    const saved = this.branchFocus;
    this.branchFocus = {
      id,
      viewport: { ...(this.keptViewport ?? this.map.viewport) },
      selection: saved?.selection ?? this.selection.stash(),
      scroll: saved?.scroll ?? {
        left: this.mapCanvas.viewportEl?.scrollLeft ?? 0,
        top: this.mapCanvas.viewportEl?.scrollTop ?? 0
      }
    };
    this.selection.restore(this.branchFocus.selection, branch);
    this.render();
    this.fitCards(branch);
    // From the command palette the keyboard is left on the page body, where the map's Esc is not heard: give it to the map.
    this.uiParts.restoreMapFocusSoon(id);
    return true;
  }
  exitBranchFocus(): boolean {
    const saved = this.branchFocus;
    if (!saved || !this.map) return false;
    this.branchFocus = null;
    this.map.viewport = { ...saved.viewport };
    this.selection.restore(saved.selection, new Set(this.map.nodes.map(node => node.id)));
    this.render();
    this.mapCanvas.viewportEl?.scrollTo?.(saved.scroll.left, saved.scroll.top);
    return true;
  }
  /** The bar over the canvas while one branch is shown alone. */
  renderBranchFocusBar(parent: HTMLElement): void {
    const focus = this.branchFocus;
    if (!focus) return;
    const node = this.mapNodeById(focus.id);
    if (!node) {
      this.branchFocus = null;
      return;
    }
    const names: string[] = [];
    const seen = new Set<string>();
    for (
      let item: MapNode | undefined = node;
      item && !seen.has(item.id);
      item = this.mapNodeById(item.parentId ?? "")
    ) {
      seen.add(item.id);
      names.unshift(this.notes.get(item.id)?.title ?? item.id);
    }
    const bar = parent.createDiv("vam-branch-focus");
    bar.createSpan({ cls: "vam-branch-focus-label", text: t("ui.branch_focus_label", names.join(" › ")) });
    this.uiParts.button(bar, t("ui.exit_branch_focus"), () => this.exitBranchFocus());
    bar.createSpan({ cls: "vam-branch-focus-key", text: "Esc" });
  }
  setFocusMode(on: boolean): void {
    if (this.focusMode === on) return;
    this.focusMode = on;
    this.render();
  }
}
