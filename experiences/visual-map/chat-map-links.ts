import { type MapSession } from "./session/map-session";
import { type TopicSelection } from "./topic-selection";
import { type MapQueue } from "./map-queue";
import { type KnowledgeRefLayer } from "./knowledge-ref-layer";
import { type MapCamera } from "./map-camera";
import { type MapCanvas } from "./map-canvas";
import { type MapChatPanel } from "./map-chat";
import { type MapChatConversation } from "./map-chat-conversation";
import { type ChatReplyLoop } from "./chat-reply-loop";
import { type Summaries } from "./summaries";
import { type MapDocument, clone, type MapNode } from "../../map-model";
import { type CorpusCard } from "./cross-map-corpus";
import { Notice } from "obsidian";
import { t } from "../../i18n";
import { livingRemovalConsumers } from "./living-node-runtime";
import { errorMessage } from "../../core/error-message";
import { visibleKnowledgeRefs } from "./knowledge-refs";
import { buildImpact } from "../../core/map-impact";
import { normalizeVaultPath } from "../../core/map-chat-guard";
import { type TopicKind } from "../../note-values";
import { NameModal } from "../../ui/modals/name-modal";
import type VisualAgentMapPlugin from "../../main";

/** How long a located card flashes (Locate on a chat result, resume item or the corner hint). */
const CHAT_LOCATE_FLASH_MS = 1200;

export interface ChatMapLinksHost {
  session(): MapSession;
  closed(): boolean;
  plugin(): VisualAgentMapPlugin;
  selection(): TopicSelection;
  mapQueue(): MapQueue;
  knowledgeRefLayer(): KnowledgeRefLayer;
  mapCamera(): MapCamera;
  mapCanvas(): MapCanvas;
  chat(): MapChatPanel | null;
  mapChatConversation(): MapChatConversation;
  chatReplyLoop(): ChatReplyLoop;
  summaries(): Summaries;
  render(): void;
}

/** The actions on topics of the open map that the chat window and the card menus share. */
export class ChatMapLinks {
  constructor(private readonly host: ChatMapLinksHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get notes(): MapSession["notes"] {
    return this.host.session().notes;
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get mapQueue(): MapQueue {
    return this.host.mapQueue();
  }
  private get knowledgeRefLayer(): KnowledgeRefLayer {
    return this.host.knowledgeRefLayer();
  }
  private get mapCamera(): MapCamera {
    return this.host.mapCamera();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get chat(): MapChatPanel | null {
    return this.host.chat();
  }
  private get mapChatConversation(): MapChatConversation {
    return this.host.mapChatConversation();
  }
  private get chatReplyLoop(): ChatReplyLoop {
    return this.host.chatReplyLoop();
  }
  private get summaries(): Summaries {
    return this.host.summaries();
  }
  private get app(): VisualAgentMapPlugin["app"] {
    return this.host.plugin().app;
  }
  private render(): void {
    this.host.render();
  }
  /** Cite: a read-only reference to the card under the selected card (the root when none is selected), through the one addKnowledgeRef entry. */
  citeCrossMapCard(card: Pick<CorpusCard, "mapId" | "mapPath" | "nodeId">): void {
    const map = this.map;
    if (!map) return;
    const selected = this.selection.state.selected;
    const parentId =
      (selected && map.nodes.some(node => node.id === selected) ? selected : undefined) ??
      map.nodes.find(node => node.parentId === null)?.id;
    if (!parentId) {
      new Notice(t("ui.knowledge_ref_need_card"));
      return;
    }
    const target = { mapId: card.mapId, nodeId: card.nodeId, mapPath: card.mapPath };
    this.mapQueue.enqueue(() => this.knowledgeRefLayer.addKnowledgeRef(target, parentId));
  }
  /**
   * "Locate" on a resume item, a result line or the corner hint: centres the card at the same zoom (the camera moves in memory
   * only, the viewport is not saved) and flashes it once.
   */
  locateChatTopic(id: string): boolean {
    const node = this.map?.nodes.find(item => item.id === id);
    if (!node) return false;
    this.mapCamera.focusNode(node, false);
    const card = this.mapCanvas.cardEls.get(id);
    if (card) {
      card.removeClass("is-chat-located");
      // Read once so a second Locate restarts the flash.
      void card.offsetWidth;
      card.addClass("is-chat-located");
      window.setTimeout(() => card.removeClass("is-chat-located"), CHAT_LOCATE_FLASH_MS);
    }
    return true;
  }
  /**
   * "Impact analysis" (F09): what this card touches in THIS map, shown read-only in the chat window. Nothing is written, no
   * provider is called, no other map is read (a reference card shows only the title this view already resolved).
   */
  async showCardImpact(id: string): Promise<void> {
    const map = this.map;
    const chat = this.chat;
    if (!map || !chat) return;
    let livingConsumerIds: string[] = [];
    try {
      livingConsumerIds = await livingRemovalConsumers(this.app, this.plugin.repo, clone(map), new Set([id]));
    } catch (error) {
      this.plugin.logs.appendLog("error", `Impact analysis: ${errorMessage(error)}`);
    }
    if (this.map !== map || this.chat !== chat) return;
    const cards = map.nodes.map(node => {
      const note = this.notes.get(node.id);
      return {
        id: node.id,
        parentId: node.parentId ?? null,
        title: note?.title ?? "",
        summary: note?.livingNode?.summary || note?.summary || ""
      };
    });
    const refs = visibleKnowledgeRefs(map).map(ref => {
      const found = this.knowledgeRefLayer.refResolved.get(ref.id);
      return { id: ref.id, parentId: ref.parentId, ...(found?.ok ? { title: found.title } : {}) };
    });
    chat.showImpact(buildImpact({ targetId: id, cards, relations: map.topicRelations ?? [], livingConsumerIds, refs }));
  }
  insideChatMapFolder(key: string): boolean {
    const root = normalizeVaultPath(this.plugin.repo.topicRoot(this.path));
    return root !== null && key.startsWith(`${root}/`);
  }
  /** "Only the type" of an ask_topic_kind: one set_topic_kind, applied like any reply, its result lines added to the answer. */
  async chatPickKind(ids: string[], kind: TopicKind): Promise<void> {
    const chat = this.chat;
    if (!chat || this.closed || chat.isBusy || this.mapChatConversation.applying || !this.map) return;
    this.mapChatConversation.applying = true;
    try {
      const lines = await this.chatReplyLoop.applyMapChatActions(
        { actions: [{ kind: "set_topic_kind", nodeIds: ids, topicKind: kind }], rejected: [] },
        { mdHashes: {}, topicHashes: {} }
      );
      if (this.chat === chat) chat.appendLines(lines);
    } catch (error) {
      if (this.chat === chat) chat.appendLines([{ status: "failed", text: errorMessage(error) }]);
    } finally {
      this.mapChatConversation.applying = false;
    }
    if (!this.closed) this.mapChatConversation.flushSteers(true);
  }
  /** Starts topic selection with exactly the card's direct subtopics picked (replacing any earlier selection). */
  selectSubtopics(node: MapNode): void {
    if (!this.map) return;
    const ids = this.map.nodes.filter(item => item.parentId === node.id).map(item => item.id);
    if (!ids.length) return;
    this.selection.selectSubtopics(ids);
    if (!this.closed) this.render();
  }
  /** The title of a card as the chat shows it (the note's title, else its path); null when the card is no longer on the map. */
  chatTopicTitle(id: string): string | null {
    const node = this.map?.nodes.find(item => item.id === id);
    return node ? (this.notes.get(id)?.title ?? node.path) : null;
  }
  /** The selection bar's "Add frame": asks for the optional label, then frames the selected topics. */
  openAddBoundary(): void {
    const ids = [...this.selection.state.multiSelected];
    if (!this.map || !ids.length) return;
    new NameModal(
      this.app,
      t("ui.canvas_boundary_name"),
      "",
      label => this.mapQueue.enqueue(async () => void (await this.summaries.addBoundary(ids, label))),
      { allowEmpty: true }
    ).open();
  }
}
