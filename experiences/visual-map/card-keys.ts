import { type Note } from "../../repository";
import type VisualAgentMapPlugin from "../../main";
import { type MapNode } from "../../map-model";
import { type CardActionId, type CardActionRunOptions } from "./card-actions";
import { type CoverEditor } from "./cover-editor";
import { type SelectionChange, type TopicSelection } from "./topic-selection";
import { type TopicChatWindows } from "./topic-chat-window";

/** Progress keys for runs that have no card (multi-select synthesis, AI merge); Obsidian file names cannot contain ":". */
/** Alt+arrow: how far a card trades places with its siblings (Up/Left earlier, Down/Right later). */
const ARROW_OFFSETS = new Map<string, -1 | 1>([
  ["ArrowUp", -1],
  ["ArrowLeft", -1],
  ["ArrowDown", 1],
  ["ArrowRight", 1]
]);

/** What the card's mouse and key input needs from the map view. */
export interface CardKeysHost {
  plugin(): VisualAgentMapPlugin;
  selection(): TopicSelection;
  topicChatWindows(): TopicChatWindows;
  coverEditor(): CoverEditor;
  cardKeyAction(
    id: CardActionId,
    node: MapNode,
    event?: KeyboardEvent,
    options?: CardActionRunOptions
  ): (() => void) | null | undefined;
  keyboardNeighbor(node: MapNode, key: string): MapNode | undefined;
  moveKeyboardFocus(target: MapNode): void;
  onCardSpaceDown(event: KeyboardEvent, node: MapNode): boolean;
  applySelectionChange(change: SelectionChange): void;
  selectMapNode(node: MapNode): void;
  suppressClickUntil(): number;
  notesLoading(): boolean;
  openDetails(node: MapNode, intent: "follow"): void;
  openCardTextEditor(
    point: { target: EventTarget | null; clientX: number; clientY: number },
    card: HTMLElement,
    node: MapNode,
    wasSelected: boolean
  ): boolean;
  startCardTitleEdit(node: MapNode): void;
}

/** What a click, a double-click and a key on a focused card do. */
export class CardKeys {
  constructor(private readonly host: CardKeysHost) {}
  /**
   * Keyboard handling for a focused card: sibling move, tree walk, delete, add, rename and select. The card actions run
   * through the card action list (cardKeyAction); one that cannot run now leaves the key alone. A key typed in a field
   * inside the card (target) or during IME composition is never taken.
   */
  onCardKeydown(event: KeyboardEvent, card: HTMLElement, node: MapNode, note: Note | undefined): void {
    if (event.target !== card) return;
    // Alt+arrow puts the card before or after its sibling (plain arrows walk the tree).
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && ARROW_OFFSETS.has(event.key)) {
      const run =
        !event.isComposing &&
        this.host.cardKeyAction("reorder-sibling", node, event, { offset: ARROW_OFFSETS.get(event.key)! });
      if (!run) return;
      event.preventDefault();
      run();
      return;
    }
    const target = this.host.keyboardNeighbor(node, event.key);
    if (target) {
      event.preventDefault();
      this.host.moveKeyboardFocus(target);
      return;
    }
    if (this.host.onCardSpaceDown(event, node)) return;
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    if (event.isComposing) return;
    if (plain && !event.shiftKey && (event.key === "Delete" || event.key === "Backspace")) {
      const run = this.host.cardKeyAction("remove", node, event);
      if (!run) return;
      event.preventDefault();
      // A held key repeats while the card is still on screen (it leaves only after the save and repaint).
      if (!event.repeat) run();
      return;
    }
    // Tab stays native: it walks into the card's tools, which have no other keyboard route (collapse, links, AI).
    const add =
      event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey
        ? "add-child"
        : event.key === "Enter" && event.shiftKey && plain
          ? "add-sibling"
          : null;
    // In selection mode Enter (with any of these) ticks the card below.
    if (add && !this.host.selection().state.multiSelectMode) {
      if (event.defaultPrevented) return; // the view scope already added the topic
      const run = this.host.cardKeyAction(add, node, event);
      if (!run) return;
      event.preventDefault();
      run();
      return;
    }
    if (event.key === "F2") {
      if (event.defaultPrevented) return; // the view scope already handled this F2
      const run = this.host.cardKeyAction("rename", node, event);
      if (!run) return;
      event.preventDefault();
      run();
      return;
    }
    if (event.key === "Enter") {
      if (this.host.selection().state.multiSelectMode) {
        this.host.applySelectionChange(this.host.selection().toggleByEnter(node.id));
      } else {
        // Enter selects the card and edits its title, as double-click does (the toolbar's Note opens the details).
        this.host.selectMapNode(node);
        const run = note && this.host.cardKeyAction("rename", node, event);
        if (!run) return;
        event.preventDefault();
        run();
      }
    }
  }
  onCardClick(event: MouseEvent, card: HTMLElement, node: MapNode): void {
    if (Date.now() < this.host.suppressClickUntil()) return;
    if ((event.target as Element).closest("button")) return;
    // Outside selection mode, Cmd/Ctrl+click is handled on pointerup (enableDrag); inside it a click just toggles.
    if ((event.metaKey || event.ctrlKey) && !this.host.selection().state.multiSelectMode) return;
    if (this.host.selection().state.multiSelectMode) {
      this.host.applySelectionChange(this.host.selection().toggleByClick(node.id));
      return;
    }
    // A click selects; an already open details sidebar follows the selection, a closed one stays closed.
    const wasSelected = this.host.selection().state.selected === node.id;
    this.host.selectMapNode(node);
    if (this.host.plugin().detailsShown() && !this.host.notesLoading()) this.host.openDetails(node, "follow");
    // A click that moved the open topic chat to this card is done; the card text editor would take the input focus from it.
    if (!this.host.topicChatWindows().switchTopicChat(node, event.target))
      this.host.openCardTextEditor(event, card, node, wasSelected);
  }
  /**
   * A card's double-click: on the cover picture it opens "Edit card", on the title it edits the title in place. The point is
   * checked against both boxes because enableDrag captures the pointer on the card, so the target is often the card.
   */
  onCardDoubleClick(event: MouseEvent, card: HTMLElement, title: HTMLElement, node: MapNode): void {
    const target = event.target as Element | null;
    if (target?.closest?.("button")) return;
    const within = (el: Element | null): boolean => {
      if (!el) return false;
      if (target === el) return true;
      const box = el.getBoundingClientRect();
      return (
        event.clientX >= box.left &&
        event.clientX <= box.right &&
        event.clientY >= box.top &&
        event.clientY <= box.bottom
      );
    };
    if (target?.closest?.(".vam-card-cover") || within(card.querySelector(".vam-card-cover"))) {
      if (this.host.coverEditor().openCoverFrameEditor(node)) event.preventDefault();
      return;
    }
    if (target !== title && !within(title)) return;
    event.preventDefault();
    this.host.startCardTitleEdit(node);
  }
}
