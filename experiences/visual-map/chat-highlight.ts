import { type ChatRun } from "./chat-action-writer";
import { t } from "../../i18n";
import { type MapDocument, type MapNode } from "../../map-model";
import type VisualAgentMapPlugin from "../../main";
import type { MapSession } from "./session/map-session";
import type { ChatTurnState } from "./chat-turn-state";
import type { RunAvailability } from "./run-availability";
import type { MapChatChainRunner } from "./map-chat-chain-run";
import { FirstCardGuide } from "./first-card-guide";
import type { TopicSelection, SelectionChange } from "./topic-selection";

/** How long the "added N cards" corner hint stays after a reply's batch. */
const CHAT_ADDED_HINT_MS = 8000;

/** What the chat's canvas marks need from the map view. */
export interface ChatHighlightHost {
  plugin(): VisualAgentMapPlugin;
  session(): MapSession;
  selection(): TopicSelection;
  chatTurn(): ChatTurnState;
  runAvailability(): RunAvailability;
  chatChainRunner(): MapChatChainRunner;
  closed(): boolean;
  render(): void;
  canvasControlsEl(): HTMLElement | null;
  locateChatTopic(id: string): boolean;
  applySelectionChange(change: SelectionChange): void;
}

/** Marks on the canvas what the chat works on and what it just made. */
export class ChatHighlight {
  /** After a reply added many cards: how many, and the first one Locate goes to. Kept across renders until it times out. */
  private chatAddedHint: { mapId: string; count: number; nodeId: string } | null = null;
  private chatAddedHintTimer: number | null = null;
  private highlightFadeTimer: number | null = null;
  /** True only while a chat reply selects its new branch root: the tool row must not pan the canvas then. */
  keepCanvasOnSelect = false;

  /** The one-time tip after the first map was made (beginner tips, step 1a). */
  readonly firstCard = new FirstCardGuide({
    plugin: () => this.plugin,
    session: () => this.host.session(),
    selecting: () => this.selection.state.multiSelectMode,
    canvasControlsEl: () => this.host.canvasControlsEl()
  });
  constructor(private readonly host: ChatHighlightHost) {}
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get chatTurn(): ChatTurnState {
    return this.host.chatTurn();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  /** The root of the branch a reply made: its first card without a parent, else the first card it made. */
  private chatBranchRoot(run: ChatRun): MapNode | undefined {
    const nodes = this.map?.nodes ?? [];
    const fresh = run.created.map(id => nodes.find(node => node.id === id)).filter((n): n is MapNode => !!n);
    return fresh.find(node => !node.parentId) ?? fresh[0];
  }
  chatSelect(ids: string[]): void {
    if (this.closed || !this.map) return;
    this.selection.chatSelect(ids);
    this.chatTurn.aiTargets = ids;
    if (!this.closed) this.host.render();
    this.armHighlightFade();
  }
  /** `selection`: the cards selected when the message was sent (see applyMapChatActions), never the selection of now. */
  chatTargetIds(selection: readonly string[]): string[] {
    const known = (ids: readonly string[]): string[] => ids.filter(id => this.map?.nodes.some(node => node.id === id));
    if (this.selection.state.multiSelectMode) return known(selection);
    const ids = known(this.chatTurn.aiTargets ?? []);
    return ids.length ? ids : known(selection);
  }
  /** Forgets the departing map's AI targets and cancels its pending fade. */
  clearChatHighlight(): void {
    if (this.highlightFadeTimer !== null) window.clearTimeout(this.highlightFadeTimer);
    this.highlightFadeTimer = null;
    this.chatTurn.aiTargets = null;
    this.firstCard.clear();
    this.hideChatAddedHint();
  }
  /** Shows "Added N cards · Locate ›" in the canvas corner for a while; the view itself does not move. */
  showChatAddedHint(created: readonly string[]): void {
    const nodeId = created.find(id => this.map?.nodes.some(node => node.id === id));
    if (!this.map || !nodeId) return;
    if (this.chatAddedHintTimer !== null) window.clearTimeout(this.chatAddedHintTimer);
    this.chatAddedHint = { mapId: this.map.id, count: created.length, nodeId };
    const timer = window.setTimeout(() => {
      if (this.chatAddedHintTimer === timer) this.hideChatAddedHint();
    }, CHAT_ADDED_HINT_MS);
    this.chatAddedHintTimer = timer;
    this.renderChatAddedHint();
  }
  private hideChatAddedHint(): void {
    if (this.chatAddedHintTimer !== null) window.clearTimeout(this.chatAddedHintTimer);
    this.chatAddedHintTimer = null;
    this.chatAddedHint = null;
    this.renderChatAddedHint();
  }
  /** (Re)draws the hint in the corner of the last render, above the zoom controls; nothing when there is none or the map changed. */
  renderChatAddedHint(): void {
    const controls = this.host.canvasControlsEl();
    if (!controls) return;
    this.firstCard.draw();
    controls.querySelector(".vam-chat-added-hint")?.remove();
    const hint = this.chatAddedHint;
    if (!hint || this.map?.id !== hint.mapId) return;
    const el = controls.createDiv({ cls: "vam-chat-added-hint", attr: { role: "status" } });
    // Shown only after a batch (MAP_CHAT_AUTO_LAYOUT_MIN_NEW or more), so the count is never one.
    el.createSpan({ text: t("ui.map_chat_added_cards", String(hint.count)) });
    const locate = el.createEl("button", { text: t("ui.map_chat_locate"), cls: "vam-chat-added-locate" });
    locate.setAttr("type", "button");
    locate.addEventListener("click", event => {
      event.stopPropagation();
      this.hideChatAddedHint();
      this.host.locateChatTopic(hint.nodeId);
    });
  }
  /** The AI's highlight (no selection mode) fades 5 s after its work ends; while a chat chain or batch runs it waits. */
  private armHighlightFade(idleSince: number | null = null): void {
    if (this.closed || !this.map) return;
    if (this.highlightFadeTimer !== null) window.clearTimeout(this.highlightFadeTimer);
    const mapId = this.map.id;
    const timer = window.setTimeout(() => {
      if (this.highlightFadeTimer !== timer) return;
      this.highlightFadeTimer = null;
      if (this.closed || !this.map || this.map.id !== mapId) return;
      if (this.selection.state.multiSelectMode || !this.selection.state.multiSelected.size) return;
      // The user took over (a Cmd-click, a marquee): what is selected is theirs now and stays.
      if (!this.selection.isPureHighlight()) {
        this.chatTurn.aiTargets = null;
        return;
      }
      if (
        this.host.chatChainRunner()?.current ||
        this.plugin.expansionCoordinator?.isRunning(this.runAvailability.multiResearchKey())
      )
        return this.armHighlightFade(null);
      const since = idleSince ?? Date.now();
      if (Date.now() - since < 5000) return this.armHighlightFade(since);
      this.chatTurn.aiTargets = null;
      this.host.applySelectionChange(this.selection.clearMulti());
    }, 1000);
    this.highlightFadeTimer = timer;
  }
  /**
   * addNode selects each card it makes, which leaves the last one selected; the reply's new branch root is the better start. Done before the later actions so a select_topics or run_map_action of the same reply keeps its selection.
   * A reply that made a ring selects nothing: a selected card would dim every other line of the picture on first sight.
   * (A topic chat does not call this: it does not move the user's selection.)
   */
  selectReply(run: ChatRun, same: () => boolean): void {
    const branchRoot = run.ringImages?.size ? undefined : this.chatBranchRoot(run);
    if (run.ringImages?.size) {
      if (same() && !this.closed) this.host.applySelectionChange(this.selection.clickEmpty());
    } else if (branchRoot && same() && !this.closed) {
      // Selecting the reply's branch root must not pan the view to fit its tool row (#56: a finished reply never moves the picture).
      this.keepCanvasOnSelect = true;
      try {
        this.host.applySelectionChange(this.selection.setSelected(branchRoot.id));
      } finally {
        this.keepCanvasOnSelect = false;
      }
      this.firstCard.arm(run.created, branchRoot.id);
    }
  }
}
