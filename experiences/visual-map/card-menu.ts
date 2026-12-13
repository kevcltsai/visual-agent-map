import { Notice, TFile, type App, type Menu } from "obsidian";
import type VisualAgentMapPlugin from "../../main";
import { t } from "../../i18n";
import { type MapDocument, type MapNode } from "../../map-model";
import { TOPIC_KINDS, type TopicKind } from "../../note-values";
import { shortcutLabel } from "../../ui/modals/keyboard-shortcuts-modal";
import { type CanvasItemEdits } from "./canvas-item-edits";
import {
  actionsFor,
  CARD_TOOLBAR,
  cardActionKind,
  shortcutKeysFor,
  titleKeyFor,
  type CardActionContext,
  type CardActionId
} from "./card-actions";
import { type MapQueue } from "./map-queue";
import { type NoteLoading } from "./note-loading";
import { type PresentationState } from "./presentation-mode";
import { aiCardsHidden } from "./prompt-run";
import { type RunAvailability } from "./run-availability";
import { type MapSession } from "./session/map-session";
import { keepSubmenuBeside } from "./submenu-beside";
import { type TextNodeLayer } from "./text-node-layer";
import { TOPIC_KIND_SHAPES, kindIconId } from "./topic-kind-shape";
import { type TopicSelection } from "./topic-selection";
import { type UiParts } from "./ui-parts";

/** What the card menus and the add list need from the map view. */
export interface CardMenuHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  uiParts(): UiParts;
  noteLoading(): NoteLoading;
  selection(): TopicSelection;
  runAvailability(): RunAvailability;
  mapQueue(): MapQueue;
  canvasItemEdits(): CanvasItemEdits;
  textNodes(): TextNodeLayer;
  presentation(): PresentationState | null;
  addNode(
    parent: MapNode | null,
    suggestedTitle: undefined,
    rebuildDerivedData: boolean,
    focus: boolean,
    kind: TopicKind,
    keyboardFocus?: boolean,
    hypothesisStart?: Record<string, never>,
    afterTextId?: string
  ): Promise<void>;
  openAiCardPopover(node: MapNode | null, parent: MapNode | null, afterTextId?: string): void;
  cardActionContext(node: MapNode | null): CardActionContext;
  whenEditing(action: () => void): void;
}

/** A card's ⋯ and right-click lists, the add list of its "+", and opening its note in a tab. */
export class CardMenu {
  constructor(private readonly host: CardMenuHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get app(): App {
    return this.host.plugin().app;
  }
  private get presentation(): PresentationState | null {
    return this.host.presentation();
  }
  private get uiParts(): UiParts {
    return this.host.uiParts();
  }
  /**
   * The "+" of a card and the toolbar's "+ Topic": a list of what to add (the six topic types and a text block). One pick makes
   * it; Enter takes the first row, "Topic". Esc closes the list and adds nothing.
   */
  openAddMenu(event: MouseEvent, parent: MapNode | null, afterTextId?: string): void {
    if (this.presentation || this.host.runAvailability().bookLock().structure) return;
    const menu = this.uiParts.newMenu();
    this.uiParts.drawInDom(menu);
    this.fillAddMenu(menu, parent, afterTextId);
    menu.showAtMouseEvent(event);
    // Enter on a freshly opened list takes its first row.
    (menu as unknown as { select?: (index: number) => void }).select?.(0);
  }
  /** The add list's rows: the six topic types and, where text may follow, a text block. */
  fillAddMenu(menu: Menu, parent: MapNode | null, afterTextId?: string): void {
    for (const kind of TOPIC_KINDS)
      menu.addItem(item =>
        item
          .setTitle(t(TOPIC_KIND_SHAPES[kind].labelKey))
          .setIcon(kindIconId(kind))
          .onClick(() =>
            this.host.whenEditing(() =>
              this.host
                .mapQueue()
                .enqueue(() =>
                  afterTextId
                    ? this.host.addNode(parent, undefined, true, true, kind, false, {}, afterTextId)
                    : this.host.addNode(parent, undefined, true, true, kind)
                )
            )
          )
      );
    menu.addSeparator();
    if (!aiCardsHidden() && !this.host.runAvailability().bookLock().ai)
      menu.addItem(item => {
        item
          .setTitle(t("ui.ai_card"))
          .setIcon("star")
          .onClick(() => this.host.whenEditing(() => this.host.openAiCardPopover(null, parent, afterTextId)));
        (item as unknown as { dom?: HTMLElement }).dom?.createSpan?.({
          cls: "vam-menu-hint",
          text: t("ui.ai_card_hint")
        });
      });
    // Text after a text block is not offered: only topics follow a block.
    if (this.host.canvasItemEdits().canEditText() && !afterTextId)
      menu.addItem(item =>
        item
          .setTitle(t("ui.text_node_add"))
          .setIcon("text-cursor-input")
          .onClick(() => this.host.whenEditing(() => this.host.textNodes().addTextNodeUnder(parent)))
      );
  }
  /** The toolbar's ⋯: the card's actions that are not on its toolbar (card-actions.ts ruleMoreSet), in the list's order. */
  openCardMoreMenu(button: HTMLElement, node: MapNode): void {
    if (!this.map || this.presentation) return;
    const menu = this.uiParts.newMenu(node.id);
    this.uiParts.drawInDom(menu);
    this.addCardActions(menu, "more", node);
    const box = button.getBoundingClientRect();
    menu.showAtPosition({ x: box.left, y: box.bottom });
  }
  /**
   * A card's right-click actions (card-actions.ts ruleContextSet): its toolbar's, a separator, then its ⋯ list. Remove (the
   * list's last) only when the caller asks for it.
   */
  addCardMenuActions(menu: Menu, node: MapNode, withRemove = false): void {
    if (!this.map) return;
    this.addCardActions(menu, "context", node, withRemove ? [] : ["remove"]);
  }
  /**
   * The card actions `surface` offers for `node` (or for a canvas image, P5.3), in order: a separator after the toolbar's part
   * and between groups. One that cannot run now stays, greyed, with its reason on the next line; a click checks again before it runs.
   */
  addCardActions(
    menu: Menu,
    surface: "more" | "context",
    node: MapNode | { image: { id: string; annotated: boolean } },
    skip: readonly CardActionId[] = []
  ): void {
    const contextNow = (): CardActionContext =>
      "image" in node ? { ...this.host.cardActionContext(null), image: node.image } : this.host.cardActionContext(node);
    const ctx = { ...contextNow(), surface };
    const kind = cardActionKind(ctx);
    const toolbar: readonly CardActionId[] = kind === "card" || kind === "ai-card" ? CARD_TOOLBAR[kind] : [];
    let section: number | "toolbar" | null = null;
    for (const { action, availability } of actionsFor(surface, ctx)) {
      if (skip.includes(action.id)) continue;
      const next = toolbar.includes(action.id) ? "toolbar" : action.group;
      if (section !== null && next !== section) menu.addSeparator();
      section = next;
      // The picture book draws its own row and submenu (book-chapter-rewrite.ts); greyed, it is a plain row with the reason.
      if (action.id === "book" && availability.ok) {
        action.run(ctx, { menu });
        continue;
      }
      const run = (newTab: boolean, target?: Menu): void =>
        this.host.whenEditing(() => {
          const now = { ...contextNow(), surface };
          if (action.available(now).ok) action.run(now, { newTab, menu: target });
        });
      let sub: Menu | undefined;
      menu.addItem(item => {
        item.setTitle(t(titleKeyFor(action, surface, ctx))).setIcon(action.iconFor?.(ctx) ?? action.icon);
        if (action.warning) item.setWarning(true);
        if (!availability.ok) {
          item.setDisabled(true);
          (item as unknown as { dom?: HTMLElement }).dom?.addClass("vam-menu-has-reason");
          this.uiParts.menuHint(item, t(availability.reasonKey, ...(availability.reasonArgs ?? [])), "vam-menu-reason");
          return;
        }
        if (action.id === "add-other") {
          sub = (item as unknown as { setSubmenu?: () => Menu }).setSubmenu?.();
          if (sub) keepSubmenuBeside(sub, menu);
          return;
        }
        item.onClick(event => run(!!event && (event.metaKey || event.ctrlKey)));
        const keys = shortcutKeysFor(action);
        if (action.id === "open-note")
          this.uiParts.menuHint(item, t("ui.card_menu_open_note_hint", shortcutLabel("Mod")));
        else if (keys?.length) this.uiParts.menuHint(item, shortcutLabel(keys[0]));
      });
      // The other topic types fill its submenu (or this menu, where submenus are not drawn); choosing one adds the topic.
      if (action.id === "add-other" && availability.ok) action.run(ctx, { menu: sub ?? menu });
    }
  }
  /** Opens the topic note in a new main-area tab (the details sidebar is the other way to read it). */
  openNoteInTab(node: MapNode): void {
    const file = this.app.vault.getAbstractFileByPath(node.path);
    if (!(file instanceof TFile)) {
      new Notice(t("ui.the_file_was_moved_or_deleted_you_can_remove_this_node_from"));
      return;
    }
    void this.app.workspace
      .getLeaf("tab")
      .openFile(file)
      .catch(error => new Notice(error instanceof Error ? error.message : String(error)));
  }
  /** True while the notes load on a map shown for editing: a card's list still opens, its writing rows greyed (the toolbar draws no ⋯ in topic selection, so no menu there). */
  cardMenuWhileLoading(): boolean {
    return (
      !!this.map &&
      !this.presentation &&
      this.host.noteLoading().notesLoading() &&
      !this.host.selection().state.multiSelectMode
    );
  }
}
