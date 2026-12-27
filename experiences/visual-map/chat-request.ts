import { withoutEarlierText } from "../../core/earlier-text";
import type { ChatView } from "./chat-view";
import { outputLanguageForMap, mapChatLanguageSources } from "../../core/content-language";
import { unitForLanguage } from "../../core/book-pipeline/length-plan";
import { effectiveSummaryRange, type SummaryItem, type TextItem } from "./canvas-items";
import { resolveKnowledgeRefs, visibleKnowledgeRefs, type RefResolution } from "./knowledge-refs";
import type { CorpusCard } from "./cross-map-corpus";
import { readAiLocked } from "../../note-values";
import {
  excerptOf,
  findCards,
  pickRanked,
  raceAbort,
  RETRIEVAL_CANDIDATE_LIMIT,
  RETRIEVAL_RESULT_LIMIT,
  turnAdmission
} from "./knowledge-retrieval";
import { runCardRank } from "../../core/card-rank-service";
import { condenseRequest, estimateCondenseCalls } from "../../core/source-gateway";
import { t, type ContentLanguage } from "../../i18n";
import { type Editor, Notice, TFile } from "obsidian";
import { type ModelChoice } from "../../ai/model-resolution";
import { PLACEHOLDER_MAP_NAMES, isPlaceholderMapTitle } from "../../core/default-names";
import { type MapDocument, type MapNode } from "../../map-model";
import { isManagedMapPath, type Note, isPlaceholder } from "../../repository";
import { bookPlanChatInput, type BookPlanChatDeps } from "./book-plan-chat";
import { type MapChatChip, type MapChatOrigin } from "./map-chat";
import type { FoundCards, ReadNotes } from "./map-chat-types";
import {
  buildMapChatContext,
  MAP_CHAT_OTHER_CARDS_LIMIT,
  type MapChatResearchNote,
  type MapChatSummary,
  type MapChatUserText,
  type MapChatOutlineNode,
  type MapChatTopicRef
} from "../../core/map-chat-context";
import { errorMessage } from "../../core/error-message";
import { mapChatSourceMaterial } from "../../core/map-chat-sources";
import { normalizeVaultPath } from "../../core/map-chat-guard";
import { outlineSize } from "./map-chat-book-ask";
import type { MapChatRequest } from "../../core/map-chat-service";
import { chatResearchReferenceGroups } from "./chat-research-sources";
import type VisualAgentMapPlugin from "../../main";
import type { MapSession } from "./session/map-session";
import type { CardTaskContext, SourceFocus } from "./card-task-context";
import { asksForOwnNotes } from "../../core/own-notes";
import { notesLookedThrough } from "./external-read";
import { whyNoNotes } from "./own-notes";
import type { RunAvailability } from "./run-availability";
import type { ChatTurnState, SourcesRead } from "./chat-turn-state";
import type { ChatRecords } from "./chat-records";
import type { ChatPicture } from "./chat-picture";
import type { ChatRollup } from "./chat-rollup";
import type { MapChatFiles } from "../../core/map-chat-files";

/** What building a map chat request needs from the map view. */
export interface ChatRequestHost {
  plugin(): Pick<
    VisualAgentMapPlugin,
    | "aiCalls"
    | "aiTasks"
    | "app"
    | "currentModelChoice"
    | "knowledgeIndex"
    | "logs"
    | "modelLabel"
    | "repo"
    | "settings"
  >;
  session(): MapSession;
  chatTurn(): ChatTurnState;
  runAvailability(): Pick<RunAvailability, "otherProviderTarget">;
  cards(): Pick<
    CardTaskContext,
    | "hypothesisLeaningOf"
    | "hypothesisStrengthOf"
    | "readMapSourceGroups"
    | "relationsEnabled"
    | "topicKindOf"
    | "usageMapField"
  >;
  chatFiles(): MapChatFiles;
  chatLog(): Pick<ChatRecords, "markOwnFilesRecorded">;
  chatPicture(): Pick<ChatPicture, "chatSelectedImage" | "readChatImage">;
  chatRollup(): Pick<ChatRollup, "finalQuestions">;
  closed(): boolean;
  refResolved(): ReadonlyMap<string, RefResolution>;
  onScreenSiblingOrder(map: MapDocument): MapNode[];
  bookPlanChatDeps(): BookPlanChatDeps;
  /** Shows a card of another map; the conversation stays open in this tab. */
  locateCrossMapCard(card: CorpusCard): Promise<void>;
  readChatFile(path: string): Promise<{ file: TFile; text: string; editor: Editor | null } | null>;
}

/** Builds what one map chat message sends, and keeps the reading of files, past cards and map sources it needs. */
export class ChatRequest {
  constructor(private readonly host: ChatRequestHost) {}
  private get plugin(): ReturnType<ChatRequestHost["plugin"]> {
    return this.host.plugin();
  }
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get chatTurn(): ChatTurnState {
    return this.host.chatTurn();
  }
  private get runAvailability(): ReturnType<ChatRequestHost["runAvailability"]> {
    return this.host.runAvailability();
  }
  private get cardContext(): ReturnType<ChatRequestHost["cards"]> {
    return this.host.cards();
  }
  private get chatFiles(): MapChatFiles {
    return this.host.chatFiles();
  }
  private get chatLog(): ReturnType<ChatRequestHost["chatLog"]> {
    return this.host.chatLog();
  }
  private get chatPicture(): ReturnType<ChatRequestHost["chatPicture"]> {
    return this.host.chatPicture();
  }
  private get chatRollup(): ReturnType<ChatRequestHost["chatRollup"]> {
    return this.host.chatRollup();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  addCrossMapCardToChat(card: Pick<CorpusCard, "mapId" | "mapPath" | "nodeId" | "title">): void {
    const key = `${card.mapId}\u0000${card.nodeId}`;
    if (this.chatTurn.chatOtherCards.has(key)) {
      new Notice(t("ui.map_search_chat_already"));
      return;
    }
    if (this.chatTurn.chatOtherCards.size >= MAP_CHAT_OTHER_CARDS_LIMIT) {
      new Notice(t("ui.map_search_chat_full_0", MAP_CHAT_OTHER_CARDS_LIMIT));
      return;
    }
    this.chatTurn.chatOtherCards.set(key, { mapId: card.mapId, nodeId: card.nodeId, mapPath: card.mapPath });
    new Notice(t("ui.map_search_chat_added_0", card.title));
  }
  /**
   * Past cards of other maps whose words match the message (P4.1): the in-memory index, never this map's own cards and never one the
   * user already added. A failure to read leaves the message as it was.
   */
  private async findPastCards(
    message: string,
    signal: AbortSignal,
    contentLanguage?: ContentLanguage
  ): Promise<CorpusCard[]> {
    const map = this.map;
    this.chatTurn.foundByWords = false;
    if (!map || !this.plugin.knowledgeIndex) return [];
    try {
      const cards = await raceAbort(this.plugin.knowledgeIndex.get(), signal, []);
      if (signal.aborted) return [];
      const candidates = findCards(
        cards,
        message,
        {
          mapId: map.id,
          keys: new Set([...this.chatTurn.chatOtherCards.values()].map(card => `${card.mapId}\u0000${card.nodeId}`))
        },
        RETRIEVAL_CANDIDATE_LIMIT
      );
      return await this.rankPastCards(candidates, message, signal, contentLanguage);
    } catch (error) {
      this.plugin.logs.appendLog("warn", `Map chat past cards: ${errorMessage(error)}`);
      this.chatTurn.foundByWords = false;
      return [];
    }
  }
  /**
   * More candidates than the chat takes: they are read again under the reference rules (a card that is gone, archived, unreadable or
   * AI-locked now is dropped before anything is sent), and one AI call, counted against this turn's call budget, orders them by meaning
   * from their titles and short excerpts. A refused budget, a failed call or a stop keeps the order of the exact step.
   */
  private async rankPastCards(
    candidates: CorpusCard[],
    message: string,
    signal: AbortSignal,
    contentLanguage?: ContentLanguage
  ): Promise<CorpusCard[]> {
    this.chatTurn.foundByWords = false;
    if (candidates.length <= RETRIEVAL_RESULT_LIMIT) return candidates;
    const resolved = await resolveKnowledgeRefs(
      candidates.map((card, index) => ({
        id: String(index),
        mapId: card.mapId,
        nodeId: card.nodeId,
        pathHint: card.mapPath
      })),
      this.plugin.repo.knowledgeRefIO(),
      { withBody: true }
    );
    const usable: { id: string; card: CorpusCard; excerpt: string }[] = [];
    for (const [index, card] of candidates.entries()) {
      const read = resolved.get(String(index));
      if (!read?.ok || signal.aborted) continue;
      const fm = await Promise.resolve(this.plugin.repo.knowledgeRefIO().noteFrontmatter(read.notePath)).catch(
        () => null
      );
      if (!fm || readAiLocked(fm)) continue;
      const part = excerptOf(read.summary ?? "", read.detail ?? "", message);
      usable.push({ id: `c${usable.length + 1}`, card, excerpt: `${part.summary}\n${part.detail}` });
    }
    if (signal.aborted) return [];
    const settings = this.plugin.settings;
    const picked = await pickRanked(
      usable,
      item => item.id,
      () =>
        runCardRank(
          this.plugin.aiCalls,
          {
            ...this.cardContext.usageMapField(),
            message,
            cards: usable.map(item => ({ id: item.id, title: item.card.title, excerpt: item.excerpt })),
            language: settings.language,
            ...(contentLanguage ? { contentLanguage } : {}),
            ...(this.chatTurn.chatTurnChoice ?? this.plugin.currentModelChoice())
          },
          { signal, admission: turnAdmission(this.chatTurn.chatTurnCalls) }
        )
    );
    if (signal.aborted) return [];
    this.chatTurn.foundByWords = picked.byWords;
    return picked.cards.map(item => item.card);
  }
  /**
   * The waiting cards for this message (the ones the user added first, then `found` ones), read again now under the reference rules
   * (a card that is gone, archived or unreadable is dropped), then forgotten. The found ones carry `foundByAi` and are named under
   * the reply (see {@link foundForReply}).
   */
  private async takeOtherMapCards(
    found: readonly CorpusCard[] = [],
    message = ""
  ): Promise<NonNullable<Parameters<typeof buildMapChatContext>[0]["otherMapCards"]>> {
    const added = [...this.chatTurn.chatOtherCards.values()].map(card => ({
      ...card,
      foundBy: undefined as CorpusCard | undefined
    }));
    this.chatTurn.chatOtherCards.clear();
    const picked = [
      ...added,
      ...found.map(card => ({ mapId: card.mapId, nodeId: card.nodeId, mapPath: card.mapPath, foundBy: card }))
    ].slice(0, MAP_CHAT_OTHER_CARDS_LIMIT);
    if (!picked.length) return [];
    const resolved = await resolveKnowledgeRefs(
      picked.map((card, index) => ({
        id: String(index),
        mapId: card.mapId,
        nodeId: card.nodeId,
        pathHint: card.mapPath
      })),
      this.plugin.repo.knowledgeRefIO(),
      { withBody: true }
    );
    const sentFound: CorpusCard[] = [];
    let cut = false;
    const cards: NonNullable<Parameters<typeof buildMapChatContext>[0]["otherMapCards"]> = [];
    for (const [index, pick] of picked.entries()) {
      const card = resolved.get(String(index));
      if (!card?.ok) continue;
      let summary = card.summary ?? "";
      let detail = withoutEarlierText(card.detail ?? "");
      if (pick.foundBy) {
        // An automatic find is held to more than a card the user added: a note locked for the AI since it was indexed stays out, and only
        // an excerpt (never the whole text) is sent.
        const fm = await Promise.resolve(this.plugin.repo.knowledgeRefIO().noteFrontmatter(card.notePath)).catch(
          () => null
        );
        if (!fm || readAiLocked(fm)) continue;
        const part = excerptOf(summary, detail, message);
        ({ summary, detail } = part);
        cut ||= part.cut;
        sentFound.push(pick.foundBy);
      }
      cards.push({
        mapTitle: card.mapTitle,
        title: card.title,
        summary,
        detail,
        notePath: card.notePath,
        ...(pick.foundBy ? { foundByAi: true } : {})
      });
    }
    this.chatTurn.foundSent = { cards: sentFound, cut, byWords: this.chatTurn.foundByWords };
    return cards;
  }
  /** The notes a message got, for the reply they went with: one of this vault opens. Nothing to tell: undefined. */
  notesForReply({ notes, missing }: SourcesRead): ReadNotes | undefined {
    if (!notes.length) return missing && { notes: [], missing };
    return {
      notes: notes.map(({ path, outside }) => ({
        path,
        ...(outside ? {} : { open: () => void this.plugin.app.workspace.openLinkText(path, this.path, "tab") })
      }))
    };
  }
  /** The past cards VAM found and sent, for the reply they went with: each opens the card it names. */
  foundForReply(found: { cards: readonly CorpusCard[]; cut: boolean }): FoundCards {
    return {
      cut: found.cut,
      cards: found.cards.map(card => ({
        mapId: card.mapId,
        mapTitle: card.mapTitle,
        title: card.title,
        open: () => void this.openFound(card)
      }))
    };
  }
  /** The list stays with the conversation, so the card's note and map may have been renamed or moved since: they are looked up by id. */
  private async openFound(card: CorpusCard): Promise<void> {
    const ref = { id: "", mapId: card.mapId, nodeId: card.nodeId, pathHint: card.mapPath };
    const now = await resolveKnowledgeRefs([ref], this.plugin.repo.knowledgeRefIO())
      .then(found => found.get(""))
      .catch(() => undefined);
    await this.host.locateCrossMapCard(now?.ok ? { ...card, mapPath: now.mapPath, notePath: now.notePath } : card);
  }
  /** Every bracket of the map for the chat context: the effective range, so the AI reads what the canvas shows (decision #6). */
  private chatSummaries(): MapChatSummary[] | undefined {
    const map = this.map;
    if (!map?.canvasItems?.some(item => item.kind === "summary")) return undefined;
    return map.canvasItems
      .filter((item): item is SummaryItem => item.kind === "summary")
      .flatMap(summary => {
        const members = effectiveSummaryRange(summary, map.nodes);
        return members.length ? [{ id: summary.id, parentId: summary.parentId, members, text: summary.text }] : [];
      });
  }
  /** Every text node of the map for the chat context; a free one (its topic is gone) goes with `parentId: null` (decision #4). */
  private chatUserTexts(): MapChatUserText[] {
    const items = this.map?.canvasItems ?? [];
    const ids = new Set((this.map?.nodes ?? []).map(node => node.id));
    // The topics that follow each text block, in map order; a map without any adds no field to any text.
    const followers = new Map<string, string[]>();
    for (const node of this.map?.nodes ?? [])
      if (node.afterTextId) followers.set(node.afterTextId, [...(followers.get(node.afterTextId) ?? []), node.id]);
    return items
      .filter((item): item is TextItem => item.kind === "text")
      .map(text => ({
        id: text.id,
        parentId: text.parentId && ids.has(text.parentId) ? text.parentId : null,
        text: text.text,
        ...(text.links?.length ? { links: text.links } : {}),
        ...(followers.has(text.id) ? { followedBy: followers.get(text.id) } : {})
      }));
  }
  /**
   * The map's sources for one chat turn (map chat and topic chat), read-only and untrusted: the documents as they are within the
   * per-turn limit, else their findings (condensed once, reused while the sources are unchanged). A stop is rethrown; a failed read
   * gives no sources. A result that arrives after the map changed or the view closed is dropped (nothing is cached or sent).
   */
  async chatMapSources(
    signal: AbortSignal,
    used: ModelChoice,
    /** What the message is about. */
    focus: SourceFocus,
    /** Hears what was read, also when nothing goes along. */
    told: (read: SourcesRead) => void = () => {}
  ): Promise<{ text: string; paths: string[]; documents: string[] } | undefined> {
    const mapPath = this.path;
    const mapId = this.map?.id;
    const conversation = this.chatTurn.chatConversation;
    const current = (): boolean =>
      !this.closed &&
      this.path === mapPath &&
      this.map?.id === mapId &&
      this.chatTurn.chatConversation === conversation;
    this.chatTurn.chatTurnCalls = 0;
    const groups = await this.cardContext.readMapSourceGroups(signal, { ...focus, room: "chat" });
    // The cards of another map are VAM's, not the user's notes.
    const notes = groups
      .filter(group => !group.id.startsWith("map:"))
      .flatMap(group => group.documents.map(({ path, external }) => ({ path, outside: external === true })));
    const missing =
      focus.ownNotes && !notes.length
        ? whyNoNotes(notesLookedThrough(this.plugin.app, mapId), focus.cards?.length ? "" : (focus.text ?? ""))
        : undefined;
    told({ notes, ...(missing ? { missing } : {}) });
    const material = await mapChatSourceMaterial({
      groups,
      mapPath,
      cache: this.chatTurn.chatSourceCache,
      condense: () => {
        // Condensing is not reserved call by call here: this turn's budget counts its worst case.
        this.chatTurn.chatTurnCalls = estimateCondenseCalls(groups);
        return this.plugin.aiTasks.condenseReferences(
          condenseRequest(this.map?.title ?? "", groups, this.cardContext.usageMapField()),
          used.model,
          used.reasoning,
          signal
        );
      },
      refuse: () => new Error(t("ui.source_context_exceeds_budget"))
    });
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    if (!current()) return undefined;
    this.chatTurn.chatSourceCache = material.cache;
    // The documents as read go along for the picture guard only: `material.text` may be findings a model condensed.
    return material.text
      ? {
          text: material.text,
          paths: material.paths,
          documents: groups.flatMap(group => group.documents.map(document => document.content))
        }
      : undefined;
  }
  /** What a chat turn sees of a card right now: the values the turn's baseline hashes are compared with. */
  chatTopicState(
    id: string,
    fresh?: Note
  ): { title: string; summary: string; detail: string; parentId: string | null } | null {
    const node = this.map?.nodes.find(item => item.id === id);
    if (!node) return null;
    const note = fresh ?? this.notes.get(id);
    const summary = note?.summary ?? "";
    return {
      title: note?.title ?? node.path,
      summary: isPlaceholder(summary) ? "" : summary,
      detail: withoutEarlierText(note?.detail ?? ""),
      parentId: node.parentId
    };
  }
  private summaryOf(id: string): string {
    return this.chatTopicState(id)?.summary ?? "";
  }
  private titleOf(node: MapNode): string {
    return this.chatTopicState(node.id)?.title ?? node.path;
  }
  private failureOf(
    id: string,
    byId: ReadonlyMap<string, MapNode>
  ): { status?: "error"; error?: string; retryWith?: string } {
    const note = this.notes.get(id);
    if (note?.status !== "error") return {};
    // A provider error with another provider to offer carries that model's label (the card's own button uses the same rule).
    const node = byId.get(id);
    const target = node ? this.runAvailability.otherProviderTarget([node]) : null;
    return {
      status: "error",
      ...(note.lastError ? { error: note.lastError } : {}),
      ...(target ? { retryWith: this.plugin.modelLabel(target) } : {})
    };
  }
  private outlineRows(map: MapDocument, byId: ReadonlyMap<string, MapNode>): MapChatOutlineNode[] {
    const depthOf = (node: MapNode): number => {
      const seen = new Set<string>([node.id]);
      let depth = 0;
      for (let at = node.parentId; at && !seen.has(at); at = byId.get(at)?.parentId ?? null) {
        seen.add(at);
        depth++;
      }
      return depth;
    };
    // Type and strength come from the same readers the cards use, so an AIM map (and an AIM card) reads as an ordinary topic.
    return this.host.onScreenSiblingOrder(map).map(node => {
      const strength = this.cardContext.hypothesisStrengthOf(node.id),
        leaning = this.cardContext.hypothesisLeaningOf(node.id);
      return {
        id: node.id,
        title: this.titleOf(node),
        summary: this.summaryOf(node.id),
        parentId: node.parentId,
        depth: depthOf(node),
        kind: this.cardContext.topicKindOf(node.id),
        ...(leaning ? { leaning } : {}),
        ...(strength ? { strength } : {}),
        // The appearance the card shows (whitelisted values only).
        color: this.notes.get(node.id)?.color,
        markers: this.notes.get(node.id)?.markers,
        styles: this.notes.get(node.id)?.style,
        ...(this.notes.get(node.id)?.aiLocked ? { aiLocked: true } : {}),
        ...this.failureOf(node.id, byId)
      };
    });
  }
  private async researchNotesNow(
    map: MapDocument,
    byId: ReadonlyMap<string, MapNode>
  ): Promise<{ researchNotes: MapChatResearchNote[]; freshDetail: Map<string, string> }> {
    // The whole text of the research this conversation ran, as the notes are now (never `this.notes`: a card may have been written
    // since), so a message after the research (or the next round of a continuation) builds on what it found.
    const researchNotes: MapChatResearchNote[] = [];
    // A researched card that is also selected is sent from the same fresh read (the view's own copy may not have caught up with the
    // research that just wrote it), so its text is never lost to a stale empty one.
    const freshDetail = new Map<string, string>();
    for (const [id, info] of this.chatTurn.chatResearched) {
      const node = info.status === "succeeded" ? byId.get(id) : undefined;
      if (!node) continue;
      try {
        const note = await this.plugin.repo.readNote(node.path, map);
        freshDetail.set(id, withoutEarlierText(note.detail));
        researchNotes.push({
          id,
          title: this.titleOf(node),
          path: node.path,
          detail: withoutEarlierText(note.detail),
          sentBefore: this.chatTurn.chatResearchSent.has(id)
        });
      } catch {
        // The note cannot be read now: it is left out like a card that is gone.
      }
    }
    return { researchNotes, freshDetail };
  }
  private async readAttachments(attached: MapChatOrigin["chips"]): Promise<{
    snippets: NonNullable<Parameters<typeof buildMapChatContext>[0]["snippets"]>;
    files: NonNullable<Parameters<typeof buildMapChatContext>[0]["files"]>;
  }> {
    const snippets: NonNullable<Parameters<typeof buildMapChatContext>[0]["snippets"]> = [];
    const files: NonNullable<Parameters<typeof buildMapChatContext>[0]["files"]> = [];
    for (const chip of attached) {
      if (chip.kind === "snippet") {
        const source = chip.path ? await this.host.readChatFile(chip.path) : null;
        snippets.push({
          path: chip.path,
          text: chip.text,
          pathGuessed: chip.pathGuessed,
          ...(source ? { fileContent: source.text } : {})
        });
      } else if (chip.kind === "file") {
        const source = await this.host.readChatFile(chip.path);
        if (source) {
          files.push({ path: source.file.path, content: source.text });
          if (this.chatFiles.noteAttached(source.file.path, source.text))
            this.chatLog.markOwnFilesRecorded(this.chatTurn.chatLastRecord);
        }
      }
    }
    return { snippets, files };
  }
  /** What the message says about the user's own notes; an automatic round goes on without them when the user's last message said so. */
  private ownNotesWish(message: string, origin: MapChatOrigin, chat: ChatView): boolean | undefined {
    if (!origin.chain) return asksForOwnNotes(message);
    const said = chat.transcript().filter(entry => entry.role === "user" && !entry.auto);
    return asksForOwnNotes(said.at(-1)?.text ?? "") === false ? false : undefined;
  }
  private ownFilesToSend(
    files: NonNullable<Parameters<typeof buildMapChatContext>[0]["files"]>,
    activeSource: Awaited<ReturnType<ChatRequestHost["readChatFile"]>>,
    snippets: NonNullable<Parameters<typeof buildMapChatContext>[0]["snippets"]>,
    mapSources: Awaited<ReturnType<ChatRequest["chatMapSources"]>>
  ): ReturnType<MapChatFiles["carry"]> {
    // Files this conversation made that hold what it wrote: sent whole so edit_md_file can update them. A file already sent as a
    // chip, the open note or a map source goes in that part, not twice.
    const sentPaths = new Set<string>();
    for (const item of [
      ...files,
      ...(activeSource ? [{ path: activeSource.file.path }] : []),
      ...snippets,
      ...(mapSources?.paths ?? []).map(path => ({ path }))
    ]) {
      const key = normalizeVaultPath(item.path);
      if (key) sentPaths.add(key);
    }
    return this.chatFiles.carry(sentPaths);
  }
  private markBrief(
    context: MapChatRequest["context"],
    facts: {
      message: string;
      chat: ChatView;
      origin: MapChatOrigin;
      continuation: NonNullable<MapChatOrigin["chain"]>["continuation"] | undefined;
      map: MapDocument;
      outline: MapChatOutlineNode[];
      selectedIds: MapChatOrigin["selectedIds"];
      attached: MapChatOrigin["chips"];
      snippets: NonNullable<Parameters<typeof buildMapChatContext>[0]["snippets"]>;
      files: NonNullable<Parameters<typeof buildMapChatContext>[0]["files"]>;
      ownFiles: Awaited<ReturnType<MapChatFiles["carry"]>>;
      activeSource: Awaited<ReturnType<ChatRequestHost["readChatFile"]>>;
      picture: ReturnType<ChatPicture["chatSelectedImage"]>;
      imageDataUrl: string | undefined;
      researchNotes: MapChatResearchNote[];
      mapSources: Awaited<ReturnType<ChatRequest["chatMapSources"]>>;
      otherMapCards: NonNullable<Parameters<typeof buildMapChatContext>[0]["otherMapCards"]>;
      bookPlan: Awaited<ReturnType<typeof bookPlanChatInput>> | undefined;
    }
  ): void {
    const {
      message,
      chat,
      origin,
      continuation,
      map,
      outline,
      selectedIds,
      attached,
      snippets,
      files,
      ownFiles,
      activeSource,
      picture,
      imageDataUrl,
      researchNotes,
      mapSources,
      otherMapCards,
      bookPlan
    } = facts;
    // A brief applies without a plan only on an empty map (no cards, text boxes or canvas items), with no earlier entry (failed ones too), as the first round, with nothing attached or included.
    // The cards of a first map also when every earlier try failed: a failed answer and its question are never sent to the AI (see
    // MapChatPanel.turns), so the conversation it reads is empty. What was read then (`chatReadsSources`) still counts for the plan rule.
    const onlyFailed = (): boolean =>
      chat
        .transcript()
        .slice(0, chat.earlierEntries())
        .every(entry => entry.role === "user" || (entry.error && !entry.stale));
    if (
      outline.length === 0 &&
      onlyFailed() &&
      this.chatUserTexts().length === 0 &&
      (map.canvasItems ?? []).length === 0 &&
      !origin.chain &&
      !continuation &&
      (!this.chatTurn.chatReadsSources || chat.earlierEntries() > 0) &&
      !this.chatTurn.chatStartedResearch &&
      selectedIds.length === 0 &&
      attached.length === 0 &&
      snippets.length === 0 &&
      files.length === 0 &&
      ownFiles.length === 0 &&
      !activeSource &&
      !picture &&
      !imageDataUrl &&
      researchNotes.length === 0 &&
      !mapSources &&
      !bookPlan &&
      visibleKnowledgeRefs(map).length === 0
    ) {
      // Cards VAM found in other maps may have been read here: the new cards only add, but a brief may come from that text and asks.
      this.chatTurn.chatFirstBuild.add(context);
      if (chat.earlierEntries() === 0 && otherMapCards.length === 0) this.chatTurn.chatBriefMayApply.add(context);
    }
    // The user's own typed message may become the brief of a final-question card the reply creates without one: a first round on a map
    // with no final question (not AIM, not a book), with nothing read from research, files, images or the continuation.
    if (
      message.trim() &&
      !origin.chain &&
      !continuation &&
      !map.bookPipeline &&
      !context.aim &&
      attached.length === 0 &&
      snippets.length === 0 &&
      files.length === 0 &&
      ownFiles.length === 0 &&
      !picture &&
      !imageDataUrl &&
      researchNotes.length === 0 &&
      !mapSources &&
      otherMapCards.length === 0 &&
      this.chatRollup.finalQuestions().length === 0
    )
      this.chatTurn.chatBriefFallback.set(context, message);
  }
  /** The titles of the maps: from the past-card index, which this message reads anyway; from the vault when there is none or it cannot be read. */
  private async mapTitles(signal: AbortSignal): Promise<string[]> {
    const index = this.plugin.knowledgeIndex;
    const titles = index ? await raceAbort(index.mapTitles(), signal, []).catch(() => null) : null;
    return titles ?? (await this.plugin.repo.topics()).map(topic => topic.title);
  }
  async buildChatRequest(
    message: string,
    chat: ChatView,
    origin: MapChatOrigin,
    signal: AbortSignal = new AbortController().signal,
    /** The model of this turn, resolved once by the conversation (after its usage notice): every AI call of the build uses it. */
    choice: ModelChoice = this.plugin.currentModelChoice()
  ): Promise<MapChatRequest> {
    this.chatTurn.chatTurnChoice = choice;
    const continuation = origin.chain?.continuation;
    const map = this.map!;
    const settings = this.plugin.settings;
    const byId = new Map(map.nodes.map(node => [node.id, node]));
    const summaryOf = (id: string): string => this.summaryOf(id);
    const titleOf = (node: MapNode): string => this.titleOf(node);
    const outline = this.outlineRows(map, byId);
    const { researchNotes, freshDetail } = await this.researchNotesNow(map, byId);
    const ref = (id: string): MapChatTopicRef | null => {
      const node = byId.get(id);
      return node
        ? {
            id,
            title: titleOf(node),
            summary: summaryOf(id),
            detail: withoutEarlierText(freshDetail.get(id) ?? this.notes.get(id)?.detail ?? ""),
            path: node.path,
            ...this.failureOf(id, byId)
          }
        : null;
    };
    const notNull = <T>(value: T | null): value is T => value !== null;
    const selectedIds = origin.selectedIds;
    const attached = origin.chips;
    const { snippets, files } = await this.readAttachments(attached);
    const chipPaths = new Set(files.flatMap(file => normalizeVaultPath(file.path) ?? []));
    // Only the note the chip shows is sent; with the chip taken off nothing is, so no edit of it has a baseline.
    const activePath = chat.currentNote();
    const activeSource = activePath ? await this.host.readChatFile(activePath) : null;
    // A research this turn starts gets the same attachments (read once, here); a later turn replaces them.
    this.chatTurn.chatTurnReferences = chatResearchReferenceGroups({
      files,
      activeFile: activeSource ? { path: activeSource.file.path, content: activeSource.text } : null,
      snippets
    });
    // Titles let the model tell "make a new map" from "go to that one"; a failure to list them only leaves the list empty.
    const mapTitles = await this.mapTitles(signal).catch(() => [] as string[]);
    // The selected picture: its words go into the context; the picture itself travels beside it, once.
    const picture = this.chatPicture.chatSelectedImage(origin.imageId);
    let imageDataUrl: string | undefined;
    if (picture) {
      imageDataUrl = await this.chatPicture.readChatImage(picture.path, choice.model, signal);
      picture.selected.imageAttached = true;
    }
    const ownNotes = this.ownNotesWish(message, origin, chat);
    this.chatTurn.notesRefused = ownNotes === false;
    let sourcesRead: SourcesRead | undefined;
    const mapSources = await this.chatMapSources(
      signal,
      choice,
      { text: message, cards: selectedIds, ownNotes },
      read => (sourcesRead = read)
    );
    // The chat's own language, worked out once: the past-card ranking and the request below use the same value.
    const chatLanguage = outputLanguageForMap(map, settings.language, ...mapChatLanguageSources(message));
    const otherMapCards = await this.takeOtherMapCards(
      await this.findPastCards(message, signal, chatLanguage),
      message
    );
    const foundNow = this.chatTurn.foundSent;
    const ownFiles = await this.ownFilesToSend(files, activeSource, snippets, mapSources);
    // The chief editor's turn: only while the plan waits for the author (gate1, plan review, running); everything else is as always.
    const bookPlan = await bookPlanChatInput(this.host.bookPlanChatDeps()).catch(() => undefined);
    const context = buildMapChatContext({
      message,
      mapTitle: map.title,
      mapFolder: this.plugin.repo.topicRoot(this.path),
      mapTitles,
      noEditableMap: !isManagedMapPath(settings, this.path),
      mapNeedsName: isPlaceholderMapTitle(map.title, PLACEHOLDER_MAP_NAMES),
      outline,
      selected: selectedIds.map(ref).filter(notNull),
      references: attached
        .filter((chip): chip is Extract<MapChatChip, { kind: "topic" }> => chip.kind === "topic")
        .map(chip => ref(chip.id))
        .filter(notNull)
        .filter(item => !selectedIds.includes(item.id)),
      snippets,
      files,
      ...(ownFiles.length ? { ownFiles } : {}),
      userTexts: this.chatUserTexts(),
      summaries: this.chatSummaries(),
      aim: !this.cardContext.relationsEnabled(),
      relations: this.cardContext.relationsEnabled() ? (map.topicRelations ?? []) : [],
      ...(this.cardContext.relationsEnabled() ? { finalQuestions: this.chatRollup.finalQuestions() } : {}),
      // This map's own references (V3.3 P4.4): a relation may end at one; the title only when it is already resolved.
      knowledgeRefs: this.cardContext.relationsEnabled()
        ? visibleKnowledgeRefs(map).map(ref => {
            const found = this.host.refResolved().get(ref.id);
            return { id: ref.id, ...(found?.ok ? { title: found.title } : {}) };
          })
        : [],
      activeFile: activeSource ? { path: activeSource.file.path, content: activeSource.text } : null,
      history: chat.turns(),
      ...(picture ? { selectedImage: picture.selected } : {}),
      ...(chat.bookOutline ? { bookOutline: true } : {}),
      ...(chat.bookLengthAnswer
        ? {
            bookLength: outlineSize(
              chat.bookLengthAnswer,
              unitForLanguage(outputLanguageForMap(map, settings.language))
            )
          }
        : {}),
      ...(researchNotes.length ? { researchNotes } : {}),
      ...(mapSources ? { mapSources } : {}),
      ...(otherMapCards.length ? { otherMapCards } : {}),
      ...(bookPlan ? { bookPlan } : {}),
      ...(continuation ? { continuation } : {})
    });
    this.chatTurn.chatChipPaths.set(context, chipPaths);
    this.markBrief(context, {
      message,
      chat,
      origin,
      continuation,
      map,
      outline,
      selectedIds,
      attached,
      snippets,
      files,
      ownFiles,
      activeSource,
      picture,
      imageDataUrl,
      researchNotes,
      mapSources,
      otherMapCards,
      bookPlan
    });
    if (settings.webResearch === false) context.webOff = true;
    // A file or a text the user attached is the note they mean. The open note goes along by itself, so it is not.
    if (sourcesRead && (files.length || snippets.length)) delete sourcesRead.missing;
    if (sourcesRead?.missing) context.ownNotesMissing = sourcesRead.missing.why === "topic" ? "topic" : "none";
    if (sourcesRead) this.chatTurn.chatSourcesRead.set(context, sourcesRead);
    // From this turn on the conversation holds source text (and what the model made of it): its writes need the user's yes.
    // After markBrief, which asks whether an earlier turn already did.
    if (context.mapSourcesSent) this.chatTurn.chatReadsSources = true;
    if (foundNow.cards.length) this.chatTurn.chatFound.set(context, foundNow);
    return {
      message,
      context,
      ...(imageDataUrl ? { imageDataUrl } : {}),
      language: settings.language,
      contentLanguage: chatLanguage,
      ...choice
    };
  }
}
