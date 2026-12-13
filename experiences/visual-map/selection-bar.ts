import { type TopicSelection } from "./topic-selection";
import { type MapSession } from "./session/map-session";
import { type MapQueue } from "./map-queue";
import { type MapLayout } from "./map-layout";
import { type TopicProperties } from "./topic-properties";
import { type BookStart } from "./book-start";
import { type UiParts } from "./ui-parts";
import { type CardTaskContext } from "./card-task-context";
import { type CardActionContext, actionsFor, titleKeyFor } from "./card-actions";
import { type MapDocument, type MapNode } from "../../map-model";
import { type Note } from "../../repository";
import { type BatchColorPopover, openBatchColorPopover, openBatchSizePopover } from "./batch-popover";
import { TOPIC_COLORS } from "../../topic-colors";
import { CARD_WIDTH } from "../../map-graph";
import { t } from "../../i18n";
import { Notice } from "obsidian";

export interface SelectionBarHost {
  session(): MapSession;
  selection(): TopicSelection;
  mapQueue(): MapQueue;
  mapLayout(): MapLayout;
  topicProperties(): TopicProperties;
  bookStart(): BookStart;
  uiParts(): UiParts;
  cardContext(): CardTaskContext;
  selectionBarEl(): HTMLElement | null;
  cardActionContext(ids: string[]): CardActionContext;
}

/** The selection bar along the canvas bottom, with its Color and Size popovers and its ⋯ menu. */
export class SelectionBar {
  constructor(private readonly host: SelectionBarHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get mapQueue(): MapQueue {
    return this.host.mapQueue();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get topicProperties(): TopicProperties {
    return this.host.topicProperties();
  }
  private get bookStart(): BookStart {
    return this.host.bookStart();
  }
  private get uiParts(): UiParts {
    return this.host.uiParts();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  private get selectionBarEl(): HTMLElement | null {
    return this.host.selectionBarEl();
  }
  private cardActionContext(ids: string[]): CardActionContext {
    return this.host.cardActionContext(ids);
  }
  /** The selection bar's Color popover (B19b); a new bar (a repaint, a changed selection) closes it. */
  batchColorPop: BatchColorPopover | null = null;
  /** The selection bar's Size popover (B19c), closed the same way. */
  private batchSizePop: BatchColorPopover | null = null;
  /**
   * The selection bar's Color popover (batch-popover.ts) above its button: the selection's one colour is pressed, or none
   * and "Mixed" when the cards differ. A click on the button again closes it; a swatch closes it and colours the selection.
   */
  openBatchColor(opener?: HTMLElement): void {
    const open = this.batchColorPop;
    open?.close(false);
    this.batchSizePop?.close(false);
    const host = opener?.parentElement;
    if (open || !opener || !host) return;
    const ids = [...this.selection.state.multiSelected];
    const colors = new Set(
      ids
        .filter(id => this.notes.get(id))
        .map(id => TOPIC_COLORS.find(color => color === this.notes.get(id)?.color) ?? null)
    );
    const outside = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (target && !pop.el.contains(target) && !opener.contains(target)) pop.close(false);
    };
    const pop = openBatchColorPopover(host, opener, colors.size > 1 ? "mixed" : ([...colors][0] ?? null), ids.length, {
      onColor: color => {
        pop.close();
        this.mapQueue.enqueue(async () => {
          await this.topicProperties.changeSelectionColor(ids, color);
          // The write repainted the bar: the focus goes to its new Color button.
          if (!opener.isConnected)
            this.selectionBarEl?.querySelector<HTMLElement>('[data-card-action="batch-color"]')?.focus();
        });
      },
      onClose: () => {
        if (this.batchColorPop === pop) this.batchColorPop = null;
        pop.el.ownerDocument?.removeEventListener("pointerdown", outside, true);
      }
    });
    pop.el.style.left = `${opener.offsetLeft}px`;
    pop.el.ownerDocument?.addEventListener("pointerdown", outside, true);
    this.batchColorPop = pop;
  }
  /**
   * The selection bar's Size popover (batch-popover.ts) above its button, as the Color one: each field shows the selection's
   * one width or height, or "Mixed" (an unset height: "Auto"). Apply closes it and resizes the selection.
   */
  openBatchSize(opener?: HTMLElement): void {
    const open = this.batchSizePop;
    open?.close(false);
    this.batchColorPop?.close(false);
    const host = opener?.parentElement;
    if (open || !opener || !host || !this.map) return;
    const ids = [...this.selection.state.multiSelected];
    const roots = this.mapLayout.rootsOf(this.map);
    const nodes = this.map.nodes.filter(node => ids.includes(node.id) && !node.aimKind && !roots.has(node.id));
    const widths = new Set(nodes.map(node => node.width ?? CARD_WIDTH));
    const heights = new Set(nodes.map(node => node.height ?? null));
    const outside = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (target && !pop.el.contains(target) && !opener.contains(target)) pop.close(false);
    };
    const state = {
      width: widths.size > 1 ? ("mixed" as const) : ([...widths][0] ?? CARD_WIDTH),
      height: heights.size > 1 ? ("mixed" as const) : ([...heights][0] ?? null)
    };
    const pop = openBatchSizePopover(host, opener, state, nodes.length, {
      onApply: change => {
        this.mapQueue.enqueue(async () => {
          await this.topicProperties.changeSelectionSize(ids, change);
          if (!opener.isConnected)
            this.selectionBarEl?.querySelector<HTMLElement>('[data-card-action="batch-size"]')?.focus();
        });
      },
      onClose: () => {
        if (this.batchSizePop === pop) this.batchSizePop = null;
        pop.el.ownerDocument?.removeEventListener("pointerdown", outside, true);
      }
    });
    pop.el.style.left = `${opener.offsetLeft}px`;
    pop.el.ownerDocument?.addEventListener("pointerdown", outside, true);
    this.batchSizePop = pop;
  }
  /**
   * The narrow bar along the canvas bottom: nothing until a card is picked, then "N selected", the toolbar actions of the card
   * action registry (Color, Size, Move to…, Merge, Research), More (everything else, ending with the gesture help) and Done. An action that
   * cannot run stays focusable (aria-disabled) and its reason is written on a line below the row. The canvas keeps its height
   * free (see `has-selection-bar`).
   */
  renderSelectionBar(workspace: HTMLElement): HTMLElement {
    this.batchColorPop?.close(false);
    this.batchSizePop?.close(false);
    const selection = workspace.createDiv("vam-selection-bar");
    const count = this.selection.state.multiSelected.size;
    workspace.toggleClass?.("has-selection-bar", count > 0);
    workspace.toggleClass?.("has-selection-why", false);
    if (!count) {
      selection.addClass("is-empty");
      return selection;
    }
    const names = [...this.selection.state.multiSelected].map(id => this.notes.get(id)?.title).filter(Boolean);
    const countLabel = selection.createSpan({ text: t("ui.selected_count_0", count) });
    countLabel.setAttr("dir", "auto");
    countLabel.setAttr("role", "status");
    countLabel.setAttr(
      "aria-label",
      t("ui.selected_0_1_2", count, names.slice(0, 2).join(t("ui.list_separator")), names.length > 2 ? "…" : "")
    );
    const context = this.cardActionContext([...this.selection.state.multiSelected]);
    // A picture-book run that owns the map takes the AI actions away, and while it plans or writes also Move to (bookLock).
    const entries = actionsFor("toolbar", context).filter(entry => !this.bookStart.offForBook(entry.availability));
    const reasons: string[] = [];
    const addMore = (): void => {
      const more = this.uiParts.button(selection, t("ui.selection_more"), () => {});
      more.setAttr("aria-label", t("ui.selection_more_hint"));
      more.setAttr("aria-haspopup", "menu");
      more.addClass("vam-selection-more");
      more.addEventListener("click", event => this.openSelectionMoreMenu(event, count));
    };
    // Merge · Research | Color Size Move to | ⋯ Done: a divider falls between groups of the bar.
    let lastGroup: number | null = null;
    for (const { action, availability } of entries) {
      if (lastGroup !== null && action.group !== lastGroup)
        selection.createSpan({ cls: "vam-selection-sep", attr: { "aria-hidden": "true" } });
      lastGroup = action.group;
      if (action.id === "finish-selection") addMore();
      // Not natively disabled: a disabled button cannot take focus, so keyboard and screen-reader users could not read why.
      const reasonText = availability.ok ? "" : t(availability.reasonKey, ...(availability.reasonArgs ?? []));
      const button = this.uiParts.button(selection, t(titleKeyFor(action, "toolbar", context)), () => {
        if (reasonText) new Notice(reasonText);
        else action.run(context, { opener: button });
      });
      if (action.id === "batch-color" || action.id === "batch-size") {
        button.setAttr("data-card-action", action.id);
        button.setAttr("aria-haspopup", "dialog");
      }
      if (reasonText) {
        button.setAttr("aria-disabled", "true");
        button.setAttr("title", reasonText);
        if (!reasons.includes(reasonText)) reasons.push(reasonText);
      }
      // The main action follows the count: Merge for two or more (its label stays plain "Merge"), Research for one.
      if (action.id === "merge") {
        if (count > 1) button.addClass("mod-cta");
      } else if (action.id === "multi-research") {
        button.setAttr("aria-label", count > 1 ? t("ui.research_0_topics", count) : t("ui.research_one_topic"));
        if (count === 1) button.addClass("mod-cta");
      } else if (action.id === "finish-selection") {
        // Esc does the same as Done (onMapKeydown ends the selection mode); the key shows on the button.
        button.setAttr("aria-label", t("ui.finish_topic_selection"));
        button.createSpan({ cls: "vam-selection-key", text: "Esc" });
      }
    }
    if (reasons.length) {
      selection.addClass("has-why");
      selection.createSpan({ cls: "vam-selection-why", text: reasons.join(" ") });
      workspace.toggleClass?.("has-selection-why", true);
    }
    return selection;
  }
  /** What the narrow selection bar has no room for: Synthesize, Copy to…, frame, summary bracket, AI lock, then Remove (a warning row, last). */
  private openSelectionMoreMenu(event: MouseEvent, count: number): void {
    const menu = this.uiParts.newMenu();
    const context = this.cardActionContext([...this.selection.state.multiSelected]);
    const entries = actionsFor("more", context).filter(entry => !this.bookStart.offForBook(entry.availability));
    const lockable = [...this.selection.state.multiSelected]
      .map(id => this.map?.nodes.find(node => node.id === id))
      .filter(
        (node): node is MapNode => !!node && !this.cardContext.isArgumentCard(node.id) && !!this.notes.get(node.id)
      );
    const locked = lockable.filter(node => this.notes.get(node.id)?.aiLocked === true).length;
    entries.forEach(({ action, availability }, index) => {
      if (index && entries[index - 1].action.group !== action.group) menu.addSeparator();
      let title = t(titleKeyFor(action, "more", context), count);
      // A mixed selection says how many are locked; a click locks the rest (all locked: unlocks all).
      if (action.id === "ai-lock-selected" && locked && locked < lockable.length)
        title += ` (${t("ui.ai_locked_some_0_1", locked, lockable.length)})`;
      menu.addItem(item => {
        item
          .setTitle(title)
          .setIcon(action.iconFor?.(context) ?? action.icon)
          .setDisabled(!availability.ok)
          .onClick(() => action.run(context, {}));
        if (action.warning) item.setWarning(true);
        if (!availability.ok) {
          // The reason goes under the greyed row (a menu item has no subtitle of its own).
          const dom = (item as unknown as { dom?: HTMLElement }).dom;
          const why = t(availability.reasonKey, ...(availability.reasonArgs ?? []));
          dom?.setAttr?.("title", why);
          dom?.addClass?.("vam-menu-item-has-why");
          dom?.createDiv?.({ cls: "vam-menu-item-why", text: why });
        }
      });
    });
    menu.showAtMouseEvent(event);
  }
}
