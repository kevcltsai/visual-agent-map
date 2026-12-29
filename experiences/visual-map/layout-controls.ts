import { type PlainView } from "./plain-view";
import { type BranchDirection, cleanBranchLayouts, allowsBranchLayout, branchDirectionOf } from "../../layouts/compose";
import { type MapSession, type Action } from "./session/map-session";
import { type MapLayout } from "./map-layout";
import { type MapCamera } from "./map-camera";
import { type MapWrite } from "./map-write";
import { type MapQueue } from "./map-queue";
import { type NoteLoading } from "./note-loading";
import { type UiParts } from "./ui-parts";
import { type PresentationState } from "./presentation-mode";
import { type MapDocument, type MapNode, clone } from "../../map-model";
import { visibleDescendants } from "./visible-descendants";
import { type History } from "../../map-history";
import { type HistoryTravel } from "./history-travel";
import { computeTidy } from "./layout-preview";
import { Notice, type Menu } from "obsidian";
import { t } from "../../i18n";
import { layoutOf, type LayoutKind, type LayoutSpacing, cardsOverlapAny } from "../../map-layout";
import { actionNotice } from "./note-style-picker";
import { MapLegend, type LegendGuide } from "./map-legend";
import { type MapChatPanel } from "./map-chat";
import type VisualAgentMapPlugin from "../../main";

const BRANCH_DIRECTIONS: BranchDirection[] = ["right", "left", "down", "up"];
const BRANCH_LABEL = {
  right: "ui.layout_direction_right",
  left: "ui.layout_direction_left",
  down: "ui.layout_direction_down",
  up: "ui.layout_direction_up"
} as const;
/** The "tidied" Notice (with Undo) stays about 4 seconds. */
const TIDY_DONE_NOTICE_MS = 4000;

export interface LayoutControlsHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  mapLayout(): MapLayout;
  mapWrite(): MapWrite;
  mapQueue(): MapQueue;
  noteLoading(): NoteLoading;
  uiParts(): UiParts;
  presentation(): PresentationState | null;
  historyTravel(): HistoryTravel;
  chat(): MapChatPanel | null;
  guide(): LegendGuide | null;
  flushChatRender(): void;
  camera(): Pick<MapCamera, "focusNode" | "fitArranged" | "showBeside" | "inLevels">;
  /** The tabs: a fold or a tidy while one shows changes only the picture. */
  plain(): PlainView;
  /** 「閱讀」 folds the third level or shows it; null: it is not on the screen, or the map has none. */
  thirdLevel(): { shown: boolean; waits: boolean; toggle(): void } | null;
}

/** How the map is arranged: tidy, direction and spacing, folding branches, a branch's own direction, and the menu over them. */
export class LayoutControls {
  readonly legend = new MapLegend(
    () => this.host.plugin(),
    () => this.host.chat(),
    () => this.host.guide()
  );
  constructor(private readonly host: LayoutControlsHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get history(): History<Action> {
    return this.host.session().history;
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get mapQueue(): MapQueue {
    return this.host.mapQueue();
  }
  private get noteLoading(): NoteLoading {
    return this.host.noteLoading();
  }
  private get uiParts(): UiParts {
    return this.host.uiParts();
  }
  private get presentation(): PresentationState | null {
    return this.host.presentation();
  }
  private travel(redo: boolean): Promise<void> {
    return this.host.historyTravel().travel(redo);
  }
  private updateHistoryButtons(): void {
    this.host.historyTravel().updateHistoryButtons();
  }
  private flushChatRender(): void {
    this.host.flushChatRender();
  }
  private focusNode(node: MapNode, persist?: boolean, measured?: boolean): void {
    this.host.camera().focusNode(node, persist, measured);
  }
  private fit(): void {
    this.host.camera().fitArranged();
  }
  /** "Tidy map": applies at once (one undo step) and says what moved, with an Undo button. */
  autoLayout(): void {
    this.runTidy();
  }
  private tidyArrange(map: MapDocument, branchId?: string): void {
    this.mapLayout.heights.layOutAgain();
    if (branchId) this.mapLayout.arrangeBranch(map, branchId, visibleDescendants(map.nodes, branchId));
    else this.mapLayout.arrangeAll(map);
  }
  /**
   * Tidy the whole map or one branch in one undo step. What moves is worked out when the write's turn comes, so a map that
   * changed meanwhile is judged as it is then. Nothing moves: a Notice and no write, no history step.
   */
  runTidy(branchId?: string): void {
    if (!this.map || this.presentation || this.noteLoading.notesLoading()) return;
    // A tab is a picture: tidying there moves only what is on screen.
    if (this.host.plain().tidy()) return;
    this.mapQueue.enqueueMapSession(async () => {
      const map = this.map;
      if (!map) return;
      const moved = computeTidy(map, copy => this.tidyArrange(copy, branchId));
      if (moved.positions.size === 0) {
        new Notice(t("ui.tidy_nothing_to_move"));
        return;
      }
      const previous = this.history.undoEntry;
      await this.mapWrite.mapChange(copy => this.tidyArrange(copy, branchId), false);
      const entry = this.history.undoEntry;
      const notes: string[] = [];
      if (map.canvasItems?.some(item => item.kind === "summary")) notes.push(t("ui.tidy_bracket_limit"));
      if (branchId && ["radial", "timeline", "fishbone"].includes(layoutOf(map).direction))
        notes.push(t("ui.tidy_whole_only"));
      const message = [t("ui.tidy_done", moved.count || moved.positions.size), ...notes].join(" ");
      if (!entry || entry === previous) {
        new Notice(message, TIDY_DONE_NOTICE_MS);
        return;
      }
      const stillHere = this.mapQueue.captureMapSession();
      // Undo only while this tidy is still the newest step of this same map; anything else just closes the Notice.
      actionNotice(
        message,
        t("ui.undo"),
        () => {
          // Re-checked inside the queue: a write queued before this click may have run first.
          if (stillHere())
            this.mapQueue.enqueueMapSession(async () => {
              if (this.history.undoEntry === entry) await this.travel(false);
            }, stillHere);
        },
        TIDY_DONE_NOTICE_MS
      );
    });
  }
  /**
   * Stores the map's arrangement and spacing and re-arranges the whole map in one undo step. A right map at standard
   * spacing leaves no `layout` field; a standard spacing is never stored.
   */
  private setLayout(patch: { direction?: LayoutKind; spacing?: LayoutSpacing }): void {
    this.mapQueue.enqueue(async () => {
      if (!this.map) return;
      const before = layoutOf(this.map);
      const direction = patch.direction ?? before.direction;
      const spacing = patch.spacing ?? before.spacing ?? "standard";
      this.mapLayout.heights.layOutAgain();
      await this.mapWrite.mapChange(map => {
        if (direction === "right" && spacing === "standard") delete map.layout;
        else map.layout = spacing === "standard" ? { direction } : { direction, spacing };
        // A branch layout that points against the new direction would be dropped on the next parse; drop it now.
        cleanBranchLayouts(map.nodes, direction);
        // A new balanced map deals the topics out again instead of keeping the sides they stand on.
        const reset = direction === "balanced" && before.direction !== "balanced";
        this.host.plain().asOriginal(() => this.mapLayout.arrangeAll(map, { reset }));
        // A balanced map decides each topic's side while arranging, so check once more with the new sides.
        if (direction === "balanced") cleanBranchLayouts(map.nodes, direction);
      }, false);
      this.fit();
    });
  }
  /**
   * "Layout" at the bottom right: Tidy map (key T) first, then direction, spacing and expand / collapse. Beside the zoom bar, at the
   * bottom left of the same layer, stand 「回報問題」 and the legend of a map with cards; `openTrust` is its 「怎麼提高可信度」.
   */
  renderLayoutButton(zoom: HTMLElement, openTrust: () => void): void {
    zoom.createSpan({ cls: "vam-controls-sep", attr: { "aria-hidden": "true" } });
    const button = zoom.createEl("button", {
      cls: "vam-layout-button",
      text: t("ui.layout"),
      attr: { "aria-label": t("ui.layout_button_tip"), title: t("ui.layout_button_tip"), "aria-haspopup": "menu" }
    });
    button.addEventListener("click", event => {
      event.stopPropagation();
      this.openLayoutMenu(event);
    });
    if (this.map && zoom.parentElement) this.legend.mount(zoom.parentElement, openTrust, !this.map.nodes.length);
  }
  /** The zoom cluster's Layout menu: collapse or expand levels, then re-arrange the whole map. */
  private openLayoutMenu(event?: MouseEvent): void {
    const menu = this.uiParts.newMenu();
    this.fillLayoutMenu(menu);
    this.uiParts.showMenuUnder(menu, event);
  }
  /** Layout: "Tidy map" first (key T), then direction, spacing and expand / collapse, each a submenu. */
  private fillLayoutMenu(menu: Menu): void {
    menu.addItem(item => {
      item
        .setTitle(t("ui.tidy_map"))
        .setIcon("workflow")
        .onClick(() => this.autoLayout());
      this.uiParts.menuHint(item, "T");
    });
    menu.addItem(item =>
      item
        .setTitle(t("ui.tidy_on_fold"))
        .setIcon("refresh-cw")
        .setChecked(this.plugin.settings.autoTidyOnFold)
        .onClick(() => {
          this.plugin.settings.autoTidyOnFold = !this.plugin.settings.autoTidyOnFold;
          void this.plugin.saveSettings();
        })
    );
    menu.addSeparator();
    // An AIM map always grows to the right.
    if (this.map && !this.map.aim) {
      const current = layoutOf(this.map);
      const directions: { direction: LayoutKind; title: string; icon: string }[] = [
        { direction: "right", title: t("ui.layout_direction_right"), icon: "arrow-right" },
        { direction: "left", title: t("ui.layout_direction_left"), icon: "arrow-left" },
        { direction: "down", title: t("ui.layout_direction_down"), icon: "arrow-down" },
        { direction: "up", title: t("ui.layout_direction_up"), icon: "arrow-up" },
        { direction: "balanced", title: t("ui.layout_direction_balanced"), icon: "move-horizontal" },
        { direction: "radial", title: t("ui.layout_direction_radial"), icon: "orbit" },
        { direction: "timeline", title: t("ui.layout_direction_timeline"), icon: "git-commit-horizontal" },
        { direction: "fishbone", title: t("ui.layout_direction_fishbone"), icon: "fish" }
      ];
      this.uiParts.addSubmenu(menu, t("ui.layout_direction"), "move-horizontal", into => {
        for (const choice of directions)
          into.addItem(item =>
            item
              .setTitle(choice.title)
              .setIcon(choice.icon)
              .setChecked(choice.direction === current.direction)
              .onClick(() => this.setLayout({ direction: choice.direction }))
          );
      });
      const spacings: { spacing: LayoutSpacing; title: string }[] = [
        { spacing: "compact", title: t("ui.layout_spacing_compact") },
        { spacing: "standard", title: t("ui.layout_spacing_standard") },
        { spacing: "spacious", title: t("ui.layout_spacing_spacious") }
      ];
      this.uiParts.addSubmenu(menu, t("ui.layout_spacing"), "move-vertical", into => {
        for (const choice of spacings)
          into.addItem(item =>
            item
              .setTitle(choice.title)
              .setIcon("move-vertical")
              .setChecked(choice.spacing === (current.spacing ?? "standard"))
              .onClick(() => this.setLayout({ spacing: choice.spacing }))
          );
      });
    }
    // What these fold shows in 「編輯」 only, and they count without the topic.
    const third = this.host.thirdLevel();
    if (third)
      return void menu.addItem(item =>
        item
          .setTitle(third.shown ? t("ui.level_fold_third") : t("ui.level_unfold_third"))
          .setIcon(third.shown ? "chevrons-down-up" : "chevrons-up-down")
          .setDisabled(third.waits)
          .onClick(() => third.toggle())
      );
    const choices: { title: string; icon: string; levels: number | null }[] = [
      { title: t("ui.collapse_all"), icon: "chevrons-down-up", levels: 0 },
      { title: t("ui.expand_all"), icon: "chevrons-up-down", levels: null },
      ...[1, 2, 3].map(level => ({ title: t("ui.expand_to_level_0", level), icon: "list-tree", levels: level }))
    ];
    this.uiParts.addSubmenu(menu, t("ui.layout_levels"), "list-tree", into => {
      for (const choice of choices)
        into.addItem(item =>
          item
            .setTitle(choice.title)
            .setIcon(choice.icon)
            .onClick(() => this.collapseTo(choice.levels))
        );
    });
  }
  /** Collapse or expand every branch in one undoable change, then fit the map. `shownLevels` as in applyCollapseLevel. A tab is folded on screen only. */
  private collapseTo(shownLevels: number | null): void {
    this.mapQueue.enqueue(async () => {
      if (!this.map) return;
      const plain = this.host.plain();
      this.mapLayout.heights.layOutAgain();
      if (plain.applyLevel(clone(this.map.nodes), shownLevels)) {
        await this.mapWrite.mapChange(map => {
          plain.applyLevel(map.nodes, shownLevels);
          plain.asOriginal(() => this.mapLayout.arrangeAll(map));
        });
        if (this.history.undoEntry) this.history.undoEntry.label = t("ui.collapse_levels");
        this.updateHistoryButtons();
      }
      await plain.repaint();
      this.fit();
    });
  }
  /**
   * Folds or unfolds a card (inside a map write): every way to fold one (its tool, the menu, the key, the AI chat) goes through
   * here, so the other cards stay or move the same. The Layout menu's "tidy after fold" switch re-arranges the whole map.
   */
  async setFolded(id: string, folded: (node: MapNode) => boolean): Promise<void> {
    const tidy = this.plugin.settings.autoTidyOnFold;
    this.mapLayout.heights.layOutAgain();
    await this.mapWrite.mapChange(map => {
      const n = map.nodes.find(item => item.id === id);
      if (n) this.foldIn(map, n, folded(n), tidy);
    });
    if (!this.map || !tidy) return;
    // Cards just unfolded were laid out with guessed heights; drawn now, the map is laid out again with the real ones.
    this.flushChatRender();
    const arrange = (map: MapDocument): void => this.host.plain().asOriginal(() => this.mapLayout.arrangeAll(map));
    if (computeTidy(this.map, arrange).positions.size) await this.mapWrite.mapChange(arrange, false);
  }
  private foldIn(map: MapDocument, n: MapNode, collapsed: boolean, tidy: boolean): void {
    const { heights } = this.mapLayout;
    // The layout takes the card at the height it last had in its new state (one pass, no second tidy).
    heights.pin(n.id, tidy ? heights.foldHeight(n.id, collapsed) : undefined, () => {
      n.collapsed = collapsed;
      // Folding moves nothing; unfolding keeps the revealed cards where they were stored and pushes only what they cover.
      this.host.plain().asOriginal(() => {
        if (tidy || !this.mapLayout.placesLocally(map)) this.mapLayout.arrangeAll(map);
        else if (!n.collapsed) {
          const revealed = new Set<string>();
          const reveal = (id: string): void => {
            for (const child of map.nodes) {
              if (child.parentId !== id || revealed.has(child.id)) continue;
              revealed.add(child.id);
              if (!child.collapsed) reveal(child.id);
            }
          };
          reveal(n.id);
          if (revealed.size) {
            this.mapLayout.pushFrom(map, revealed);
            // A card still covered after the push (a revealed card over its own neighbour) falls back to the whole layout.
            if (cardsOverlapAny(map.nodes, revealed, this.mapLayout.cardHeightOf, this.mapLayout.cardWidthOf))
              this.mapLayout.arrangeAll(map);
          }
        }
      });
    });
  }
  /** Folds or unfolds a card's branch: the card's fold tool and its menu entry. */
  toggleCollapsed(node: MapNode): void {
    if (this.host.plain().toggleFold(node.id)) return;
    // With "tidy after fold" on the camera centres on this card too.
    const tidy = this.plugin.settings.autoTidyOnFold;
    this.mapQueue.enqueue(async () => {
      const mark = this.history.mark();
      await this.setFolded(node.id, n => !n.collapsed);
      if (!this.map) return;
      if (!tidy) {
        if (this.map.nodes.some(item => item.id === node.id && !item.collapsed)) {
          this.flushChatRender();
          this.host.camera().showBeside(node.id);
        }
        return;
      }
      // The second layout with the real heights belongs to the fold's undo step.
      this.history.collapseSince(mark);
      const placed = this.map?.nodes.find(item => item.id === node.id);
      // 逐層看 has its own places and would open the card instead of centring it: the user stays where they are.
      if (placed && !this.host.camera().inLevels(placed.id)) this.focusNode(placed, true, true);
    });
  }
  /** The directions this branch may take of its own: those the parse keeps (never the one opposite its parent's). */
  branchLayoutChoices(node: MapNode): BranchDirection[] {
    const map = this.map;
    if (!map || !node.parentId) return [];
    const mapDirection = layoutOf(map).direction;
    if (!allowsBranchLayout(mapDirection)) return [];
    // Offer only what `cleanBranchLayouts` keeps: a value it would delete on parse must never be written.
    return BRANCH_DIRECTIONS.filter(direction => {
      const trial = clone(map.nodes);
      const target = trial.find(item => item.id === node.id);
      if (!target) return false;
      target.layout = { direction };
      cleanBranchLayouts(trial, mapDirection);
      return !!target.layout;
    });
  }
  /** One undo step: sets or clears this branch's own arrangement (null follows the map), then re-arranges. */
  private async changeBranchLayout(node: MapNode, direction: BranchDirection | null): Promise<void> {
    if (!this.map) return;
    const latest = this.map.nodes.find(item => item.id === node.id);
    if (!latest) return;
    if (direction && !this.branchLayoutChoices(latest).includes(direction)) return;
    if ((branchDirectionOf(latest) ?? null) === direction) return;
    await this.mapWrite.mapChange(map => {
      const current = map.nodes.find(item => item.id === node.id);
      if (!current) return;
      if (direction) current.layout = { direction };
      else delete current.layout;
      cleanBranchLayouts(map.nodes, layoutOf(map).direction);
      this.host.plain().asOriginal(() => this.mapLayout.arrangeAll(map));
    }, false);
  }
  /** Inspector section: how the branch under this topic is arranged (D9). Absent for a root and for radial, timeline and fishbone maps. */
  renderBranchLayoutSection(panel: HTMLElement, node: MapNode): void {
    const choices = this.branchLayoutChoices(node);
    if (!choices.length) return;
    const section = panel.createDiv("vam-inspector-section vam-branch-layout-section");
    section.createEl("strong", { text: t("ui.branch_layout"), cls: "vam-topic-tree-heading vam-section-heading" });
    const group = section.createDiv("vam-branch-layout vam-choice-group");
    group.setAttr("role", "group");
    group.setAttr("aria-label", t("ui.branch_layout"));
    // Choosing re-reads the topic and repaints the group, as the colour menu does, so the panel need not be reopened.
    const paint = (focusDirection?: BranchDirection | null): void => {
      group.empty();
      const latest = this.map?.nodes.find(item => item.id === node.id) ?? node;
      const current = branchDirectionOf(latest) ?? null;
      const options: { direction: BranchDirection | null; label: string }[] = [
        { direction: null, label: t("ui.branch_layout_follow") },
        ...this.branchLayoutChoices(latest).map(direction => ({ direction, label: t(BRANCH_LABEL[direction]) }))
      ];
      for (const option of options) {
        const choice = this.uiParts.button(group, option.label, () =>
          this.mapQueue.enqueue(async () => {
            await this.changeBranchLayout(node, option.direction);
            paint(option.direction);
          })
        );
        const on = option.direction === current;
        choice.setAttr("aria-pressed", String(on));
        if (on) choice.addClass("is-pressed");
        if (focusDirection !== undefined && option.direction === focusDirection) choice.focus();
      }
    };
    paint();
  }
}
