import { errorNotice } from "./note-style-picker";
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
  CONTEXT_FRONT,
  CONTEXT_FRONT_NO_TOOLBAR,
  contextWithoutToolbar,
  shortcutKeysFor,
  titleKeyFor,
  type CardActionContext,
  type CardActionId
} from "./card-actions";
import { type CardMarks } from "./card-marks";
import { type MapQueue } from "./map-queue";
import { latestNoteBackup } from "./note-backup";
import { type NoteLoading } from "./note-loading";
import { type PresentationState } from "./presentation-mode";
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
  cardMarks(): CardMarks;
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
  /** For one card, a selection of cards, or (null) none. */
  cardActionContext(target: MapNode | readonly string[] | null): CardActionContext;
  whenEditing(action: () => void, ids: readonly string[]): void;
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
    if (this.presentation || this.host.runAvailability().bookLock(parent ? [parent.id] : undefined).structure) return;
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
            this.host.whenEditing(
              () =>
                this.host
                  .mapQueue()
                  .enqueue(() =>
                    afterTextId
                      ? this.host.addNode(parent, undefined, true, true, kind, false, {}, afterTextId)
                      : this.host.addNode(parent, undefined, true, true, kind)
                  ),
              parent ? [parent.id] : []
            )
          )
      );
    menu.addSeparator();
    // Text after a text block is not offered: only topics follow a block.
    if (this.host.canvasItemEdits().canEditText() && !afterTextId)
      menu.addItem(item =>
        item
          .setTitle(t("ui.text_node_add"))
          .setIcon("text-cursor-input")
          .onClick(() =>
            this.host.whenEditing(() => this.host.textNodes().addTextNodeUnder(parent), parent ? [parent.id] : [])
          )
      );
  }
  /** The toolbar's ⋯: the card's actions that are not on its toolbar (card-actions.ts ruleMoreSet), in the list's order. */
  openCardMoreMenu(button: HTMLElement, node: MapNode): void {
    if (!this.map || this.presentation) return;
    const menu = this.uiParts.newMenu(node.id);
    this.uiParts.drawInDom(menu);
    this.addCardActions(menu, "more", node);
    this.host.cardMarks().addPutAwayTag(menu, node.id);
    const box = button.getBoundingClientRect();
    menu.showAtPosition({ x: box.left, y: box.bottom });
  }
  /**
   * A card's right-click actions (card-actions.ts ruleContextSet): the few used most (CONTEXT_FRONT), then 「更多」 with all the
   * others in the order of the ⋯ list. Remove only when the caller asks for it. `at`: the card has no toolbar, so the list
   * has its AI and Style too, and they open there.
   */
  addCardMenuActions(menu: Menu, node: MapNode, withRemove = false, at?: () => HTMLElement | null): void {
    if (!this.map) return;
    const front = at ? CONTEXT_FRONT_NO_TOOLBAR : CONTEXT_FRONT;
    this.addCardActions(menu, "context", node, withRemove ? [] : ["remove"], front, at);
    this.host.cardMarks().addPutAwayTag(menu, node.id);
    this.uiParts.addSubmenu(menu, t("ui.card_menu_more"), "more-horizontal", into => {
      this.uiParts.drawInDom(into);
      this.addCardActions(into, "context", node, front);
    });
  }
  /** The list of a right-click on a card, or on every picked card when it is one of them. `card`: drawn there, for the Menu key. `at`: see addCardMenuActions. */
  openCardMenu(event: MouseEvent, id: string, card: Element, at?: () => HTMLElement | null): void {
    event.preventDefault();
    const { multiSelected, multiSelectMode } = this.host.selection().state;
    // Loading: only the card's own list, never the selection's rows.
    const ids = !this.cardMenuWhileLoading() && multiSelected.has(id) ? [...multiSelected] : [id];
    const menu = this.uiParts.newMenu(id);
    // One topic outside topic selection: the card's whole list (its toolbar's, then its ⋯ list, Remove last), drawn by
    // Obsidian so a greyed row can show its reason.
    const topic = ids.length === 1 ? this.map?.nodes.find(item => item.id === id) : undefined;
    if (topic && !multiSelectMode) {
      this.uiParts.drawInDom(menu);
      this.addCardMenuActions(menu, topic, true, at);
    } else this.addSelectionRows(menu, ids, topic);
    // The Menu key and Shift+F10 send a contextmenu event at (0, 0): put the menu beside the card, where a keyboard user is.
    if (event.clientX === 0 && event.clientY === 0) {
      const box = card.getBoundingClientRect();
      menu.showAtPosition({ x: box.left, y: box.bottom });
    } else menu.showAtMouseEvent(event);
  }
  /** A right-click on a selection of cards (`topic`: the only card in it): the summary bracket, and one card's style. */
  addSelectionRows(menu: Menu, ids: readonly string[], topic?: MapNode): void {
    const context = this.host.cardActionContext(ids);
    const { host } = context;
    menu.addItem(item =>
      item
        .setTitle(t("ui.summary_add"))
        .setIcon("brackets")
        .onClick(() => host.addSummary(ids))
    );
    if (topic)
      menu.addItem(item =>
        item
          .setTitle(t("ui.note_style_menu"))
          .setIcon("palette")
          .onClick(() => host.noteStyle(topic))
      );
  }
  /**
   * The card actions `surface` offers for `node` (or for a canvas image, P5.3), in order: a separator after the toolbar's part
   * and between groups. One that cannot run now stays, greyed, with its reason on the next line; a click checks again before it runs.
   * `only`: just these, in this order and without separators.
   */
  addCardActions(
    menu: Menu,
    surface: "more" | "context",
    node: MapNode | { image: { id: string; annotated: boolean } },
    skip: readonly CardActionId[] = [],
    only?: readonly CardActionId[],
    at?: () => HTMLElement | null
  ): void {
    const contextNow = (): CardActionContext =>
      "image" in node
        ? { ...this.host.cardActionContext(null), image: node.image }
        : { ...this.host.cardActionContext(node), oldVersion: () => this.oldVersion(node) };
    const ctx = { ...contextNow(), surface };
    const kind = cardActionKind(ctx);
    const toolbar: readonly CardActionId[] = kind === "card" ? CARD_TOOLBAR[kind] : [];
    let section: number | "toolbar" | null = null;
    const offered = at ? contextWithoutToolbar(ctx) : actionsFor(surface, ctx);
    const rows = only ? only.flatMap(id => offered.find(({ action }) => action.id === id) ?? []) : offered;
    for (const { action, availability } of rows) {
      if (skip.includes(action.id)) continue;
      const next = toolbar.includes(action.id) ? "toolbar" : action.group;
      if (!only && section !== null && next !== section) menu.addSeparator();
      section = next;
      // The picture book draws its own row and submenu (book-chapter-rewrite.ts); greyed, it is a plain row with the reason.
      if (action.id === "book" && availability.ok) {
        action.run(ctx, { menu });
        continue;
      }
      const run = (newTab: boolean, target?: Menu): void =>
        this.host.whenEditing(() => {
          const now = { ...contextNow(), surface };
          if (action.available(now).ok) action.run(now, { newTab, menu: target, opener: at?.() ?? undefined });
        }, []);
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
  private oldVersion({ path }: MapNode): (() => void) | null {
    let kept: string | null = null;
    try {
      const { noteStyles, settings } = this.host.plugin();
      kept = latestNoteBackup(this.app, { styleFolder: noteStyles.folder(), language: settings.language, path });
    } catch {
      // One extra row must never keep the card's whole menu from opening.
    }
    const file = kept;
    if (!file) return null;
    return () => void this.app.workspace.openLinkText(file, "", "tab").catch((error: unknown) => errorNotice(error));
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
      .catch(error => errorNotice(error));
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
