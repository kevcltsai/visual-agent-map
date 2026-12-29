import type { ChatKept } from "./chat-action-writer";
import type { ChatTurns } from "./chat-turns";
import type { ComparisonCard } from "./chat-comparison-card";
import { type MapSession } from "./session/map-session";
import { type TopicSelection } from "./topic-selection";
import { type MapQueue } from "./map-queue";
import { type KnowledgeRefLayer } from "./knowledge-ref-layer";
import { type MapCamera } from "./map-camera";
import { type MapCanvas } from "./map-canvas";
import { type MapChatPanel } from "./map-chat";
import { type MapChatHost } from "./map-chat-types";
import { type Summaries } from "./summaries";
import { type MapDocument, type MapNode } from "../../map-model";
import { type CorpusCard } from "./cross-map-corpus";
import { Notice } from "obsidian";
import { t } from "../../i18n";
import { justDoneOf } from "./just-done";
import { errorMessage } from "../../core/error-message";
import { isPlaceholder } from "../../core/note-placeholder";
import { visibleKnowledgeRefs } from "./knowledge-refs";
import { buildImpact } from "../../core/map-impact";
import { normalizeVaultPath } from "../../core/map-chat-guard";
import { type TopicKind } from "../../note-values";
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
  chatTurns(): Pick<ChatTurns, "applying" | "apply" | "flushSteers" | "writer">;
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
  private get chatTurns(): ReturnType<ChatMapLinksHost["chatTurns"]> {
    return this.host.chatTurns();
  }
  private get summaries(): Summaries {
    return this.host.summaries();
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
    this.flash(this.mapCanvas.cardEls.get(id));
    return true;
  }
  /**
   * "Save as a new card" under a comparison: whether it may, and the save, after which the map goes to the card. What came of it also
   * stands at the top left with the rest of what was just finished, where it is seen over a card being read too.
   */
  comparisonHost(
    comparisons: () => Pick<ComparisonCard, "block" | "save">
  ): Required<Pick<MapChatHost, "comparisonSaveBlock" | "saveComparison">> {
    return {
      comparisonSaveBlock: (comparison, anchor) => comparisons().block(comparison, anchor),
      saveComparison: async (comparison, anchor) => {
        const mapId = this.map?.id;
        const told = justDoneOf(this.plugin);
        if (mapId) told.tellSaved(mapId, null);
        const result = await comparisons().save(comparison, anchor);
        if (mapId) told.tellSaved(mapId, result.ok ? { id: result.nodeId } : { failed: "card", why: result.reason });
        if (result.ok) this.showMadeCard(result.nodeId);
        return result;
      }
    };
  }
  /** The card a press in the chat just made (a saved comparison): the map goes to it and it flashes once; a card being read stays. */
  private showMadeCard(id: string): void {
    const node = this.map?.nodes.find(item => item.id === id);
    if (!node || this.closed) return;
    this.mapCamera.showMade(node);
    // 逐層看 draws a card of its own for it.
    const drawn = this.mapCamera.inLevels(id)
      ? this.mapCanvas.stageEl?.querySelector<HTMLElement>(`[data-level-id="${CSS.escape(id)}"]`)
      : this.mapCanvas.cardEls.get(id);
    this.flash(drawn);
  }
  private flash(card: HTMLElement | null | undefined): void {
    if (!card) return;
    card.removeClass("is-chat-located");
    // Read once so a second Locate restarts the flash.
    void card.offsetWidth;
    card.addClass("is-chat-located");
    window.setTimeout(() => card.removeClass("is-chat-located"), CHAT_LOCATE_FLASH_MS);
  }
  /**
   * "Impact analysis" (F09): what this card touches in THIS map, shown read-only in the chat window. Nothing is written, no
   * provider is called, no other map is read (a reference card shows only the title this view already resolved).
   */
  async showCardImpact(id: string): Promise<void> {
    const map = this.map;
    const chat = this.chat;
    if (!map || !chat) return;
    const cards = map.nodes.map(node => {
      const note = this.notes.get(node.id);
      return {
        id: node.id,
        parentId: node.parentId ?? null,
        title: note?.title ?? "",
        summary: note?.summary ?? ""
      };
    });
    const refs = visibleKnowledgeRefs(map).map(ref => {
      const found = this.knowledgeRefLayer.refResolved.get(ref.id);
      return { id: ref.id, parentId: ref.parentId, ...(found?.ok ? { title: found.title } : {}) };
    });
    chat.showImpact(buildImpact({ targetId: id, cards, relations: map.topicRelations ?? [], refs }));
  }
  insideChatMapFolder(key: string): boolean {
    const root = normalizeVaultPath(this.plugin.repo.topicRoot(this.path));
    return root !== null && key.startsWith(`${root}/`);
  }
  /** "Only the type" of an ask_topic_kind: one set_topic_kind, applied like any reply, its result lines added to the answer. */
  async chatPickKind(ids: string[], kind: TopicKind): Promise<void> {
    const chat = this.chat;
    if (!chat || this.closed || chat.isBusy || this.chatTurns.applying || !this.map) return;
    this.chatTurns.applying = true;
    try {
      const lines = await this.chatTurns.apply(
        { actions: [{ kind: "set_topic_kind", nodeIds: ids, topicKind: kind }], rejected: [] },
        { mdHashes: {}, topicHashes: {} }
      );
      if (this.chat === chat) chat.appendLines(lines);
    } catch (error) {
      if (this.chat === chat) chat.appendLines([{ status: "failed", text: errorMessage(error) }]);
    } finally {
      this.chatTurns.applying = false;
    }
    if (!this.closed) this.chatTurns.flushSteers(true);
  }
  /** Starts topic selection with exactly the card's direct subtopics picked (replacing any earlier selection). */
  selectSubtopics(node: MapNode): void {
    if (!this.map) return;
    this.selectTopics(this.map.nodes.filter(item => item.parentId === node.id).map(item => item.id));
  }
  /** Starts topic selection with exactly these cards picked; the selection stays until the user ends it. */
  private selectTopics(ids: readonly string[]): void {
    const known = ids.filter(id => this.map?.nodes.some(node => node.id === id));
    if (!known.length) return;
    this.selection.selectSubtopics(known);
    if (!this.closed) this.render();
  }
  /** What the chat window does with the cards its lines name. */
  chatCards(): Pick<MapChatHost, "locateTopic" | "selectTopics" | "keptStands" | "letGo"> {
    return {
      locateTopic: id => this.locateChatTopic(id),
      selectTopics: ids => this.selectTopics(ids),
      keptStands: kept => this.chatTurns.writer.keptStands(kept),
      letGo: kept => this.letGo(kept)
    };
  }
  /** 「照改」: the user's own sentences an answer had left out go after all, as one undo step. */
  private async letGo(kept: ChatKept): Promise<boolean> {
    const chat = this.chat;
    if (!chat || this.closed || chat.isBusy || this.chatTurns.applying) return false;
    let done = false;
    this.chatTurns.applying = true;
    try {
      await this.host.plugin().mutate(async () => void (done = await this.chatTurns.writer.letGo(kept)));
    } catch (error) {
      if (this.chat === chat) chat.appendLines([{ status: "failed", text: errorMessage(error) }]);
    } finally {
      this.chatTurns.applying = false;
    }
    if (!this.closed) this.chatTurns.flushSteers(true);
    return done;
  }
  /** The title of a card as the chat shows it (the note's title, else its path); null when the card is no longer on the map. */
  chatTopicTitle(id: string): string | null {
    const node = this.map?.nodes.find(item => item.id === id);
    return node ? (this.notes.get(id)?.title ?? node.path) : null;
  }
  /** What the chat asks about cards by their title, and the quick research of the card a reply doubts. */
  titleHost(levels: {
    card(id: string, requirements?: string): Promise<boolean>;
  }): Pick<MapChatHost, "topicTitle"> & Required<Pick<MapChatHost, "topicSummary" | "newestCard" | "researchCard">> {
    return {
      topicTitle: id => this.chatTopicTitle(id),
      topicSummary: id => {
        if (this.plugin.settings.followSummary !== true) return null;
        const summary = this.notes.get(id)?.summary ?? "";
        return isPlaceholder(summary) ? "" : summary;
      },
      newestCard: title => this.map?.nodes.filter(node => this.chatTopicTitle(node.id) === title).at(-1)?.id ?? null,
      researchCard: async (id, words) => {
        if (this.chatTopicTitle(id) !== null) return levels.card(id, words);
        new Notice(t("ui.card_task_gone"));
        return false;
      }
    };
  }
  /** The selection bar's "Add frame": frames the selected topics at once and opens the frame's label for typing (it may stay empty). */
  openAddBoundary(): void {
    const ids = [...this.selection.state.multiSelected];
    if (!this.map || !ids.length) return;
    if (this.summaries.foldedAway(ids)) return void new Notice(t("ui.level_folded_in_all"));
    this.mapQueue.enqueue(async () => {
      const id = await this.summaries.addBoundary(ids);
      if (id && !this.closed) this.summaries.editBoundaryLabel(id);
    });
  }
}
