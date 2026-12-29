import { withoutEarlierText } from "../../core/earlier-text";
import { cardDepth, hasFullResearch } from "../../core/card-depth";
import { handwritingRequest } from "../../ai/note-style-handwriting";
import { isPureAiDetail, plannedUpdateMode } from "../../core/detail-ai-hash";
import type { UpdateMode } from "../../ai/note-style-recipe";
import {
  cardOutputLanguage,
  existingNoteLanguage,
  isPlaceholderText,
  outputLanguageForMap,
  rememberedOutputLanguage
} from "../../core/content-language";
import { summaryDirectionContext, treeTextNodes } from "./canvas-items";
import { summaryForPrompt } from "./note-write-helpers";
import { noteLanguageOf, t, translateNote, type ContentLanguage } from "../../i18n";
import { Notice, TFile } from "obsidian";
import { sourceNodeId, sourceRevision, type ReferenceGroup } from "../../ai/reference-materials";
import { legacyNoteWithoutManaged } from "../../core/legacy-ai-card";
import { resolveMapSources } from "./map-sources";
import { ownNotesPlace } from "./own-notes";
import {
  basisIds,
  citedOutlineText,
  isFinalQuestion,
  supportOf,
  withRootFallback,
  type BasisLink
} from "./question-plan";
import { premiseLine } from "../../core/steps/task/fragments";
import { forgetExternalReads, keepExternalReads } from "./external-read";
import { externalScrubRoots, loadExternalSources, scrubExternalPaths, type ExternalScope } from "./external-sources";
import { sourceBudgetTokens, SOURCE_CONTEXT_TOKEN_BUDGET } from "../../ai/context-builder";
import { MAP_CHAT_SOURCE_CHAR_LIMIT } from "../../core/map-chat-sources";
import type { PickTopic } from "../../core/source-pick";
import { resolveTaskModel, type ModelChoice } from "../../ai/model-resolution";
import {
  CLAUDE_WHOLE_SOURCE_TOKEN_LIMIT,
  claudeTokens,
  readSourceGroups,
  scrubReferenceGroups
} from "../../core/source-gateway";
import { analysisRoles, type MapDocument, type MapNode } from "../../map-model";
import type { CardActionContext } from "./card-actions";
import { imageOfRoot } from "./image-root";
import { withoutLogSections } from "../../core/steps/task/merge-check";
import {
  labelCurrentSummary,
  labelFullKnowledge,
  labelOldFindings,
  labelVisualReferences,
  thinkingOriginDocumentBlock
} from "./steps/fragments";
import { type Note } from "../../repository";
import { emptyNoteStyleStore, type NoteStyleStore, type RunStyle } from "../../ai/note-style-store";
import { summaryLead } from "../../core/deep-summary";
import { UNRESEARCHED_MARK, type PlanNode } from "./subtree-plan";
import { actionNotice, styleIssueText } from "./note-style-picker";
import { type TopicKind, type HypothesisLeaning, type HypothesisStrength } from "../../note-values";
import type { ResearchPlanRequest } from "../../core/steps/research-plan/step";
import { staleSourceNote, type CardOutcome } from "../../core/research-plan";
import { childContribution } from "../../core/integration-content";
import {
  TaskOptions,
  type RunOnceModel,
  imageReferencesFromMarkdown,
  TaskSourceSettings,
  type OutputLanguageMemory
} from "./modals";
import type { App } from "obsidian";
import type VisualAgentMapPlugin from "../../main";
import { cardVault } from "../../core/card-vault";

/** A card of a map as a review lists it: its title (else the file path), summary and status. */
export function describeCard(
  map: MapDocument | null,
  notes: ReadonlyMap<string, Note>,
  id: string
): { title: string; summary: string; status: string } | undefined {
  const node = map?.nodes.find(item => item.id === id);
  if (!node) return undefined;
  const note = notes.get(id);
  return { title: note?.title ?? node.path, summary: note?.summary ?? "", status: note?.status ?? "idea" };
}

/** What a task is about: decides which notes of a large folder outside the vault it gets. Nothing given: the map as a whole. */
export interface SourceFocus {
  /** The cards the task works on, together. */
  cards?: readonly string[];
  /** The cards of a batch, each a task of its own: every one gets its own notes, the folder is read once. */
  each?: readonly string[];
  /** The user's words. */
  text?: string;
  /** The user's words ask for their own notes: this vault is searched, also when it is no source of the map. False: they say not to. */
  ownNotes?: boolean;
  /** What still goes in whole: a chat message, or one card researched by Claude; absent: any other request. */
  room?: "chat" | "claude";
}

const FITS: Record<NonNullable<SourceFocus["room"]> | "request", (texts: readonly string[]) => boolean> = {
  chat: texts => texts.reduce((sum, text) => sum + text.length, 0) <= MAP_CHAT_SOURCE_CHAR_LIMIT,
  claude: texts => texts.reduce((sum, text) => sum + claudeTokens(text), 0) <= CLAUDE_WHOLE_SOURCE_TOKEN_LIMIT,
  request: texts => texts.reduce((sum, text) => sum + sourceBudgetTokens(text), 0) <= SOURCE_CONTEXT_TOKEN_BUDGET
};

/** What the card task context needs from the map view. */
export interface CardTaskHost {
  app(): App;
  plugin(): VisualAgentMapPlugin;
  map(): MapDocument | null;
  notes(): Map<string, Note>;
  path(): string;
  mapChange(change: (map: MapDocument) => void, rebuildDerivedData?: boolean): Promise<void>;
  externalScope(): ExternalScope;
  /** Keeps this vault's notes as a source of the open map, so what follows on it reads them too. */
  keepOwnNotes(): Promise<void>;
  imagePurposeAbove(node: MapNode): Note | undefined;
  chooseTopicStyle(node: MapNode): Promise<void>;
  /** The card of this id; during a paint it reads the paint's index. */
  nodeById(id: string): MapNode | undefined;
}

/**
 * What a card's AI task reads about it: the cards above it, its writing style and language, the map's sources and the
 * final question's premise. Read-only for the map except the remembered output language.
 */
export class CardTaskContext {
  private noStyleFiles?: NoteStyleStore;
  constructor(private readonly host: CardTaskHost) {}
  private get app(): App {
    return this.host.app();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get map(): MapDocument | null {
    return this.host.map();
  }
  private get notes(): Map<string, Note> {
    return this.host.notes();
  }
  private get path(): string {
    return this.host.path();
  }
  /** The notes of the cards above, root first: read once for the two texts below. */
  ancestorNotes(node: MapNode): Promise<Note[]> {
    return Promise.all(this.ancestorChain(node).map(n => this.plugin.repo.readNote(n.path, this.map ?? undefined)));
  }
  async ancestorContext(node: MapNode, language: ContentLanguage, above = this.ancestorNotes(node)): Promise<string> {
    const ancestors = (await above).map(
      info =>
        `- ${info.title}\n  ${labelCurrentSummary(language)}: ${summaryForPrompt(summaryLead(info.summary), language)}`
    );
    const premise = this.finalPremiseLine(node);
    if (premise) ancestors.push(premise);
    return ancestors.join("\n");
  }
  /** The root and path titles (no summaries): the part of the ancestors the context builder never cuts. */
  async ancestorPathContext(node: MapNode, above = this.ancestorNotes(node)): Promise<string> {
    const lines = (await above).map(note => `- ${note.title}`);
    const premise = this.finalPremiseLine(node);
    if (premise) lines.push(premise);
    return lines.join("\n");
  }
  ancestorChain(node: MapNode): MapNode[] {
    const chain: MapNode[] = [],
      seen = new Set([node.id]);
    let parent = node.parentId;
    while (parent && !seen.has(parent)) {
      seen.add(parent);
      const n = this.map?.nodes.find(item => item.id === parent);
      if (!n) break;
      chain.unshift(n);
      parent = n.parentId;
    }
    return chain;
  }
  /** The text nodes the user wrote under `nodeId`, as a read-only block for the prompt; empty when there are none (decision #4). */
  userTextContext(nodeId: string): string {
    if (!this.map?.canvasItems?.length) return "";
    const { attached } = treeTextNodes(
      this.map.canvasItems,
      this.map.nodes.map(node => node.id)
    );
    // A topic that follows a text block reads that block first (read-only context, like the topic's own text blocks).
    const after = this.map.nodes.find(node => node.id === nodeId)?.afterTextId;
    const first = after ? attached.filter(text => text.id === after) : [];
    return [...first, ...attached.filter(text => text.parentId === nodeId)]
      .map(text => `- ${text.text.replace(/\n/g, "\n  ")}`)
      .join("\n");
  }
  /** The brackets under `nodeId` as the "direction from the user" block of an integration prompt; nothing at all when it has none (decision #6). */
  summaryDirections(nodeId: string): { summaryDirections?: string } {
    const items = this.map?.canvasItems;
    if (!items?.some(item => item.kind === "summary") || !this.map) return {};
    const titles = new Map(this.map.nodes.map(node => [node.id, this.notes.get(node.id)?.title ?? ""]));
    const text = summaryDirectionContext(items, this.map.nodes, nodeId, id => titles.get(id) ?? "");
    return text ? { summaryDirections: text } : {};
  }
  /**
   * `{ toneText }` for a proposal run (new subtopics, selection synthesis), or nothing when the tone is academic. Only the
   * tones the run, the topic and the map name are asked: no template level, so a proposal still takes no tone from a style.
   */
  async proposalTone(
    note: Pick<Note, "toneId" | "noteStyle" | "topicKind"> | undefined,
    options?: Pick<TaskOptions, "noteStyle" | "outputLanguage">
  ): Promise<{ toneText: string } | Record<string, never>> {
    await this.refreshNoteStyles();
    const { toneText } = this.noteStyles.runStyle({
      choice: { style: options?.noteStyle },
      topic: { style: note?.noteStyle, tone: note?.toneId },
      kind: note?.topicKind ?? "topic",
      outputLanguage: options?.outputLanguage ?? this.plugin.settings.language
    });
    return toneText ? { toneText } : {};
  }
  /**
   * Content template for an AI update of this topic: this run's choice, then the topic, then the topic type's style.
   * Nothing is written to the topic: a dialog choice holds for this run only, and a topic template that no longer exists
   * is only reported.
   */
  async detailTemplateFor(
    node: MapNode,
    chosenStyle?: string,
    gate?: { shown: boolean },
    outputLanguage: ContentLanguage = this.plugin.settings.language,
    forceTemplate?: string,
    /** The run only adds its findings on top of a note that is not pure AI text: "AI suggested" stands aside for the standard sections. */
    onTopOfHandwriting?: boolean
  ): Promise<RunStyle> {
    const note = await this.plugin.repo.readNote(node.path, this.map ?? undefined);
    await this.noteStyles.refresh();
    const resolved = this.topicStyle(
      note,
      chosenStyle,
      outputLanguage,
      forceTemplate,
      onTopOfHandwriting === true && !isPureAiDetail(note)
    );
    const { missing } = resolved.issues;
    this.noticeBlockIssues(resolved.issues, gate);
    this.noticeKindMissing(resolved.issues, note.topicKind ?? "topic", note.detailTemplateId, gate);
    this.noticeNoteSectionsUnusable(resolved, gate);
    this.noticeTopicStyleMissing(node, note, missing);
    return resolved;
  }
  /**
   * The note style for content that has no topic choice of its own (new integrated topics, child contributions); a dialog
   * choice comes first. A style file that does not parse stops the run; `notify` shows a template block problem once per `gate`.
   */
  async mapStyle(
    language: ContentLanguage,
    options: { style?: string; notify?: boolean; gate?: { shown: boolean }; kind?: TopicKind } = {}
  ): Promise<RunStyle> {
    await this.refreshNoteStyles();
    return this.mapStyleCached(language, options);
  }
  /** `mapStyle` without the refresh, for the two merge call sites that resolve the style after the notes were read (`detailTemplate` and `logHeadings`). */
  mapStyleCached(
    language: ContentLanguage,
    options: { style?: string; notify?: boolean; gate?: { shown: boolean }; kind?: TopicKind } = {}
  ): RunStyle {
    const result = this.noteStyles.runStyle({
      choice: { style: options.style },
      kind: options.kind ?? "topic",
      outputLanguage: language
    });
    if (options.notify) {
      this.noticeBlockIssues(result.issues, options.gate);
      if (options.kind) this.noticeKindMissing(result.issues, options.kind, undefined, options.gate);
    }
    return result;
  }
  /** Reads the style blocks and files again so an entry sees edits made since the last run; a failure keeps the cached styles. */
  async refreshNoteStyles(): Promise<void> {
    try {
      await this.noteStyles.refresh();
    } catch (error) {
      console.warn("Visual Agent Map note styles refresh", error);
    }
  }
  /**
   * The note style of a topic run without notifying or writing anything (see detailTemplateFor). A style file that does
   * not parse stops the run with a message naming file and line; a template block that does not parse only shows a Notice
   * at the entry of a run and the built-in template stands in.
   */
  topicStyle(
    note: Note,
    chosenStyle?: string,
    outputLanguage: ContentLanguage = this.plugin.settings.language,
    forceTemplate?: string,
    handwritten?: boolean
  ): RunStyle {
    return this.noteStyles.runStyle(
      handwritingRequest(
        this.plugin.settings,
        {
          choice: { style: chosenStyle },
          // A book chapter is always written on the book-chapter template (the card's own style and template are not used or changed).
          topic: forceTemplate
            ? { template: forceTemplate, tone: note.toneId }
            : { style: note.noteStyle, template: note.detailTemplateId, tone: note.toneId },
          kind: note.topicKind ?? "topic",
          outputLanguage,
          detail: note.detail
        },
        handwritten
      )
    );
  }
  /** What the card actions ask about the map and any card of it. */
  cardFacts(): Pick<
    CardActionContext,
    "aimMap" | "analysisRole" | "note" | "finalQuestion" | "textAfterResearch" | "titles"
  > {
    return {
      aimMap: !!this.map?.aim,
      analysisRole: id => analysisRoles(this.map?.nodes ?? []).get(id) ?? null,
      note: id => this.notes.get(id),
      finalQuestion: id => this.isFinalQuestionId(id),
      textAfterResearch: id => {
        const note = this.notes.get(id);
        return note && this.textAfterResearch(note);
      },
      titles: ids => ids.map(id => this.notes.get(id)?.title ?? id).join(t("ui.list_separator"))
    };
  }
  /**
   * What a research that is no whole rewrite (one card, or 快速研究) does with the text a card has: "kept", new text is added,
   * or "rewritten". The card's own style decides, and a text that is not all the AI's is never merged into. Undefined: there is no text.
   */
  textAfterResearch(note: Note): "kept" | "rewritten" | undefined {
    if (!cardDepth(note)) return undefined;
    let mode: UpdateMode | undefined;
    try {
      mode = this.topicStyle(note).updateMode;
    } catch {
      // A style file that does not parse stops the run itself and says so there.
    }
    return plannedUpdateMode(mode, true, note) === "top" ? "kept" : "rewritten";
  }
  async topicReferenceGroup(
    sources: Pick<MapNode, "path">[],
    mode: "strong" | "summary" = "strong",
    /** `origin: false` leaves each note's Thinking Origin out (an AI merge never sends it). */
    options: {
      origin?: boolean;
      language?: ContentLanguage;
      /** On a map with a final question: a card never researched says so in its document. */
      markUnresearched?: boolean;
      /** A planned parent's integration: only these cards give their full text, the others the summary. */
      fullPaths?: ReadonlySet<string>;
      /** Cards not updated in this run: their document says so. */
      stale?: ReadonlyMap<string, Exclude<CardOutcome, "written">>;
      /** Tells how many notes with a full text went in as summaries only. */
      onSummaryOnly?: (count: number) => void;
    } = {}
  ): Promise<ReferenceGroup> {
    const language = options.language ?? this.plugin.settings?.language ?? "zh-TW";
    let summaryOnly = 0;
    const notes = await Promise.all(
      sources.map(source => this.plugin.repo.readNote(source.path, this.map ?? undefined))
    );
    // The file as the other source paths read it, so a citation of this topic carries its node id and file revision, not those of the text below.
    const files = await Promise.all(
      sources.map(async source => {
        const file = this.app.vault.getAbstractFileByPath(source.path);
        return file instanceof TFile ? legacyNoteWithoutManaged(await cardVault(this.app).read(file)) : undefined;
      })
    );
    const documents = sources.map((source, index) => {
      const note = notes[index];
      const finding = note.newFindings.trim();
      const visuals = [note.visualReferences.trim(), imageReferencesFromMarkdown(note.detail)]
        .filter(Boolean)
        .join("\n\n");
      // A planned parent's integration (fullPaths): the one rule of childContribution; otherwise every note in full.
      const given =
        options.fullPaths && mode === "strong"
          ? childContribution(note, options.fullPaths.has(source.path))
          : undefined;
      const full = given ? given === "full" || given === "detail" : mode === "strong";
      if (given === "summary" && note.detail.trim()) summaryOnly++;
      const staleOutcome = options.stale?.get(source.path);
      // The update log keeps the conclusions of earlier runs: a planned parent must not read them as the card's current ones.
      const detail = (options.fullPaths ? withoutLogSections(note.detail) : withoutEarlierText(note.detail)).trim();
      const content = [
        staleOutcome ? staleSourceNote(staleOutcome, language) : "",
        `${labelCurrentSummary(language)}: ${summaryForPrompt(note.summary, language) || translateNote(noteLanguageOf(language), "detail.no_conclusion_yet")}`,
        options.markUnresearched && (note.status === "idea" || note.status === "error") && !note.detail.trim()
          ? `${UNRESEARCHED_MARK} placeholder summary, not researched`
          : "",
        visuals ? `${labelVisualReferences(language)}\n${visuals}` : "",
        full && detail ? `${labelFullKnowledge(language)}\n${detail}` : "",
        finding ? `${labelOldFindings(language)} ${finding}` : "",
        note.thinkingOrigin && options.origin !== false ? thinkingOriginDocumentBlock(note.thinkingOrigin) : ""
      ]
        .filter(Boolean)
        .join("\n\n");
      const file = files[index];
      return file === undefined
        ? { path: source.path, content }
        : { path: source.path, content, nodeId: sourceNodeId(file), rev: sourceRevision(file) };
    });
    options.onSummaryOnly?.(summaryOnly);
    return {
      id: `mind-map:${this.map?.id ?? "selected"}`,
      name: t("ui.selected_mind_map_notes"),
      location: this.path,
      documents
    };
  }
  /** The outline of everything a final question cites, as one outline under the one limit (see citedOutlineText). */
  citedTreeOutlines(id: string): string[] {
    if (!this.isFinalQuestionId(id)) return [];
    const text = citedOutlineText(this.subtreePlanNodes(), this.basisRelations(), id);
    return text ? [text] : [];
  }
  /** What the next-step dialogs need to preselect and record this map's output language (D-2026-10-88). */
  outputLanguageMemory(): OutputLanguageMemory {
    const remembered = rememberedOutputLanguage(this.map);
    return {
      ...(remembered ? { outputLanguage: remembered } : {}),
      ...(this.map?.title ? { mapTitle: this.map.title } : {}),
      rememberOutputLanguage: language =>
        this.plugin.mutate(() =>
          this.host.mapChange(map => {
            if (language) map.outputLanguage = language;
            else delete map.outputLanguage;
          }, false)
        )
    };
  }
  /** The map's saved sources, read from the map the dialog opened on (not the one open when the task starts). */
  taskSourceSettings(focus: SourceFocus = {}): TaskSourceSettings {
    const mapPath = this.path;
    const mapId = this.map?.id;
    const topics = this.pickTopics(focus);
    return {
      mapSources: async signal => {
        // 「不要用我的筆記」: nothing of the map's sources goes along; the map keeps them.
        if (focus.ownNotes === false) return [];
        if (focus.ownNotes) {
          forgetExternalReads(this.app, mapId);
          await this.host.keepOwnNotes();
        }
        const fits = FITS[focus.room ?? "request"];
        return (await this.readLivingMapSourceReport(signal, mapPath, mapId, topics, fits, focus.ownNotes)).groups;
      }
    };
  }
  /** The words of a task, for picking notes: its cards and the user's message, and what stands above them. */
  private pickTopics({ cards = [], each, text = "" }: SourceFocus): (PickTopic & { card?: string })[] {
    const nodes = this.map?.nodes ?? [];
    const byId = new Map(nodes.map(node => [node.id, node]));
    // A name VAM gave says nothing, and 「未命名」 is what Obsidian calls every new note.
    const named = (title: string): string => (isPlaceholderText(title) ? "" : title);
    const titleOf = (node: MapNode): string =>
      named(this.notes.get(node.id)?.title ?? node.path.slice(node.path.lastIndexOf("/") + 1).replace(/\.md$/, ""));
    const mapTitle = named(this.map?.title ?? "");
    const about = (ids: readonly string[]): PickTopic => {
      const own = ids.flatMap(id => byId.get(id) ?? []);
      const above = new Set(own.flatMap(node => this.ancestorChain(node)));
      return {
        own: [text, ...own.map(titleOf)].join("\n"),
        ...(text ? { message: true as const } : {}),
        around: [
          mapTitle,
          ...[...above].map(titleOf),
          ...own.map(node => summaryLead(this.notes.get(node.id)?.summary ?? ""))
        ].join("\n")
      };
    };
    if (each) return each.map(card => ({ card, ...about([card]) }));
    if (cards.some(id => byId.has(id)) || text.trim()) return [about(cards)];
    return [
      {
        own: [mapTitle, ...nodes.filter(node => !node.parentId).map(titleOf)].join("\n"),
        around: nodes.map(titleOf).join("\n")
      }
    ];
  }
  /** The map a request's token usage is counted under (this view's map file). */
  usageMapField(): { usageMapPath?: string } {
    return this.path ? { usageMapPath: this.path } : {};
  }
  /** The fields every plan request of this map shares. */
  planRequestBase(
    model: string,
    languageSource: ReturnType<CardTaskContext["batchLanguageSource"]>,
    /** The level a run of several calls started with; absent: the current one. */
    reasoning = this.plugin.currentModelChoice().reasoning
  ): Pick<ResearchPlanRequest, "usageMapPath" | "language" | "contentLanguage" | "model" | "reasoning"> {
    return {
      ...this.usageMapField(),
      language: this.plugin.settings.language,
      contentLanguage: outputLanguageForMap(
        languageSource ?? this.map,
        this.plugin.settings.language,
        this.map?.title ?? ""
      ),
      model,
      reasoning
    };
  }
  /** The map's language inputs as they are when a batch starts: a copy, so a later map switch cannot change the batch. */
  batchLanguageSource(): Pick<MapDocument, "title" | "outputLanguage"> | undefined {
    return this.map ? { title: this.map.title, outputLanguage: this.map.outputLanguage } : undefined;
  }
  /** The language a batch card is written in: the batch's own map snapshot decides, not the map on screen now. */
  batchCardLanguage(
    languageSource: Pick<MapDocument, "title" | "outputLanguage"> | undefined,
    note: { title: string } & Parameters<typeof existingNoteLanguage>[0]
  ): ContentLanguage {
    return cardOutputLanguage(
      languageSource ?? this.map,
      this.plugin.settings.language,
      note.title,
      existingNoteLanguage(note)
    );
  }
  /** The model and reasoning a tree really uses: a run-once choice, otherwise the current one. */
  modelFor(runOnce?: RunOnceModel): ModelChoice {
    return resolveTaskModel({ runOnce, current: this.plugin.currentModelChoice() });
  }
  /** The map's sources for an AI request: a stop (AbortError) is rethrown so nothing is sent; any other read failure gives no sources. */
  readMapSourceGroups(signal: AbortSignal, focus?: SourceFocus): Promise<ReferenceGroup[]> {
    return readSourceGroups(this.taskSourceSettings(focus).mapSources, signal);
  }
  /** Same authorization and scrubbing as the existing task-source exit, with
   * optional failures retained for Living Node rather than hidden from users. */
  async readLivingMapSourceReport(
    signal: AbortSignal,
    mapPath = this.path,
    mapId = this.map?.id,
    topics = this.pickTopics({}),
    fits = FITS.request,
    ownNotes = false
  ): Promise<{ groups: ReferenceGroup[]; unavailable: number }> {
    const sources = await this.plugin.repo.readMapSources(mapPath);
    const own = ownNotes || sources.some(source => source.kind === "vault");
    const external = {
      sources: loadExternalSources(this.app, mapId),
      scope: this.host.externalScope(),
      topics,
      fits,
      ...(own ? { own: ownNotesPlace(this.app, this.plugin.settings) } : {})
    };
    if (!sources.length && !external.sources.length && !own) return { groups: [], unavailable: 0 };
    const { groups, unreadable, externalUnreadable, externalReads } = await resolveMapSources(
      { app: this.app, readMap: path => this.plugin.repo.readMap(path), external },
      sources,
      mapPath,
      signal
    );
    if (mapId !== undefined) keepExternalReads(this.app, mapId, externalReads, externalUnreadable.length);
    const roots = await externalScrubRoots(external.sources);
    return {
      groups: roots.length ? scrubReferenceGroups(groups, text => scrubExternalPaths(text, roots)) : groups,
      unavailable: unreadable.length + externalUnreadable.length
    };
  }
  subtreePlanNodes(): PlanNode[] {
    return this.planNodesOf(this.map, this.notes);
  }
  /** The cards an integration of this card reads: its subtopics and the cards it derives from or that support it. */
  basisNodes(id: string): MapNode[] {
    const live = this.map;
    if (!live) return [];
    return basisIds(this.subtreePlanNodes(), this.basisRelations(), id).flatMap(other => {
      const found = live.nodes.find(item => item.id === other);
      return found ? [found] : [];
    });
  }
  /** The map's links plus, for a final question with nothing linked to it, a link to the root of every other tree. */
  basisRelations(): BasisLink[] {
    const nodes = this.subtreePlanNodes();
    let relations: BasisLink[] = [...(this.map?.topicRelations ?? [])];
    for (const node of this.map?.nodes ?? [])
      if (this.isFinalQuestionId(node.id)) relations = withRootFallback(nodes, relations, node.id);
    return relations;
  }
  planNodesOf(map: MapDocument | null, notes: ReadonlyMap<string, Note>): PlanNode[] {
    return (map?.nodes ?? []).map(item => {
      const note = notes.get(item.id);
      return {
        id: item.id,
        parentId: item.parentId ?? null,
        title: note?.title ?? item.path,
        summary: note?.summary ?? "",
        researched: !!note && note.status !== "idea" && note.status !== "error",
        ...(note?.researchOverview ? { overview: true } : {})
      };
    });
  }
  /** Whether this card holds a full research, which a quick one never replaces. */
  hasFullResearch(id: string): boolean {
    return hasFullResearch(this.notes.get(id));
  }
  /** Whether this card is the map's final-question card (see question-plan.ts `isFinalQuestion`). */
  isFinalQuestionId(id: string): boolean {
    return this.isFinalQuestionOf(this.map, this.notes, id);
  }
  isFinalQuestionOf(map: MapDocument | null, notes: ReadonlyMap<string, Note>, id: string): boolean {
    const note = notes.get(id);
    return (
      !!map &&
      map.bookPipeline === undefined &&
      isFinalQuestion(note, false) &&
      map.nodes.some(node => node.id === id && node.parentId === null)
    );
  }
  /** Hypothesis and evidence features exist on ordinary maps only: not AIM. */
  relationsEnabled(): boolean {
    return !!this.map;
  }
  /** The type to show: only a topic on an ordinary map has one other than "topic" (AIM shows none). */
  topicKindOf(id: string): TopicKind {
    const node = this.host.nodeById(id);
    if (!this.relationsEnabled() || !node) return "topic";
    return this.notes.get(id)?.topicKind ?? "topic";
  }
  /** The strength to show on a card: only a hypothesis on an ordinary map has one. */
  hypothesisStrengthOf(id: string): HypothesisStrength | undefined {
    const node = this.map?.nodes.find(item => item.id === id);
    if (!this.relationsEnabled() || !node || !this.isHypothesis(id)) return undefined;
    return this.notes.get(id)?.hypothesisStrength ?? "none";
  }
  /** The leaning to show on a card: only a hypothesis on an ordinary map has one. */
  hypothesisLeaningOf(id: string): HypothesisLeaning | undefined {
    const node = this.map?.nodes.find(item => item.id === id);
    if (!this.relationsEnabled() || !node || !this.isHypothesis(id)) return undefined;
    return this.notes.get(id)?.hypothesisLeaning ?? "undecided";
  }
  isHypothesis(id: string): boolean {
    return this.notes.get(id)?.topicKind === "hypothesis";
  }
  describeForReview(id: string): { title: string; summary: string; status: string } | undefined {
    return describeCard(this.map, this.notes, id);
  }
  /** Whether this card stands for a picture (see image-root.ts); its note's prompt is then the purpose the picture was opened for. */
  isImageRootId(id: string): boolean {
    return !!this.map && !!imageOfRoot(this.map.canvasItems ?? [], this.map.nodes, id);
  }
  /** The plugin's note style store. A plugin without one (a test double) has no style folder: nothing changes then. */
  get noteStyles(): NoteStyleStore {
    return (
      (this.plugin as { noteStyles?: NoteStyleStore }).noteStyles ??
      (this.noStyleFiles ??= emptyNoteStyleStore(() => this.plugin.settings))
    );
  }
  /**
   * A template block that cannot be read does not stop the run: the built-in template stands in, and the user is told.
   * Only the entry of a run calls this (resolving for a label, a dialog or a write-back never does). `gate` makes a
   * group of runs (a batch) tell the user once.
   */
  noticeBlockIssues(issues: RunStyle["issues"], gate?: { shown: boolean }): void {
    const issue = issues.blockIssues[0];
    if (!issue || gate?.shown) return;
    if (gate) gate.shown = true;
    new Notice(t("ui.preview_issue_0_1_2", issue.fileName ?? issue.id, issue.line, styleIssueText(issue)));
  }
  /**
   * The structure set for a topic type was not found: say so, once per `gate`. The topic's own missing structure is told by
   * its own Notice, so it is skipped here. Nothing is written to the topic.
   */
  private noticeKindMissing(
    issues: RunStyle["issues"],
    kind: TopicKind,
    topicTemplateId: string | undefined,
    gate?: { shown: boolean }
  ): void {
    const ref = this.plugin.settings.noteStyleByKind?.[kind];
    if (!ref || ref === topicTemplateId || !issues.missing.includes(ref) || gate?.shown) return;
    if (gate) gate.shown = true;
    new Notice(t("ui.note_style_kind_missing_0_1", t(`ui.topic_kind_${kind}`), ref.replace(/^(?:builtin|file):/, "")));
  }
  /** "AI suggested" on a note whose sections cannot be followed: the run uses the general research sections; the log says so, once per `gate` (nothing for the user to do). */
  private noticeNoteSectionsUnusable(style: RunStyle, gate?: { shown: boolean }): void {
    if (style.aiSections?.mode !== "note-unusable" || gate?.shown) return;
    if (gate) gate.shown = true;
    this.plugin.logs?.appendLog("info", t("ui.note_style_note_sections_unusable"));
  }
  /**
   * The topic's own `note-style`, `detail-template` or `tone` could not be read: one Notice with a button that opens the
   * topic's style chooser. Only the entry of a run calls this, and the topic file is never rewritten.
   */
  private noticeTopicStyleMissing(node: MapNode, note: Note, missing: readonly string[]): void {
    const messages: string[] = [];
    const named = (ref: string): string => `${ref.replace(/^(?:builtin|file|style):/, "")}.md`;
    const isFile = (ref: string): boolean => ref.startsWith("style:") || ref.startsWith("file:");
    if (note.noteStyle && missing.includes(note.noteStyle))
      messages.push(
        isFile(note.noteStyle)
          ? t("ui.note_style_file_missing_0", named(note.noteStyle))
          : t("ui.detail_template_missing_0", note.noteStyle)
      );
    // An old template or tone is only read when the topic has no readable `note-style` of its own.
    if (note.detailTemplateId && missing.includes(note.detailTemplateId))
      messages.push(
        isFile(note.detailTemplateId)
          ? t("ui.note_style_file_missing_0", named(note.detailTemplateId))
          : t("ui.detail_template_missing_0", note.detailTemplateId)
      );
    if (note.toneId && missing.includes(note.toneId)) messages.push(t("ui.note_style_tone_missing_0", note.toneId));
    if (messages.length)
      actionNotice(messages.join(" "), t("ui.note_style_switch"), () => void this.host.chooseTopicStyle(node));
  }
  /** One line (title and brief, 600 characters at most) of the final question this card is part of the support of, else of the picture root above it; "" for none. */
  private finalPremiseLine(node: MapNode): string {
    if (!this.map || this.map.bookPipeline !== undefined) return "";
    // Data, not instructions: the brief goes in as a quoted value, cut so title and brief together are 600 characters at most.
    const line = (note: Note): string => {
      const title = note.title.replace(/\s+/g, " ").trim();
      const brief = [...note.prompt.replace(/\s+/g, " ").trim()]
        .slice(0, Math.max(0, 600 - [...title].length))
        .join("");
      return premiseLine(title, brief);
    };
    const picture = this.host.imagePurposeAbove(node);
    const otherwise = picture ? line(picture) : "";
    const roots = this.map.nodes.filter(
      item => item.parentId === null && item.id !== node.id && this.isFinalQuestionId(item.id)
    );
    if (!roots.length) return otherwise;
    const nodes = this.subtreePlanNodes();
    const relations = this.basisRelations();
    for (const root of roots) {
      const note = this.notes.get(root.id);
      if (!note || !supportOf(nodes, relations, root.id).includes(node.id)) continue;
      return line(note);
    }
    return otherwise;
  }
}
