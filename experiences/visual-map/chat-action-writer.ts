import { aiWordsIn } from "../../core/note-write";
import { oldWordsKept, summaryRegion } from "../../core/repository-note-body";
import { summaryWhoseTagsStay } from "../../core/detail-ai-hash";
import { movedPaths, presentPath } from "../../core/moved-paths";
import { keepsTheirPoints } from "../../core/card-points-reply";
import { cardText, cardVault, editedCard, settledCard } from "../../core/card-vault";
import { clip as clipLine } from "../../core/clip";
import { summaryAtRisk, type KeptOfUser } from "../../core/user-words-write";
import type { OnBookSave } from "../../map-history";
import {
  addAnchor,
  addAnchorRelation,
  anchorRelationAllowed,
  ANCHOR_LIMIT,
  convertToAnnotatedImage,
  findAnchorableImage,
  findAnnotatedImage,
  setImageNote,
  isAnnotatedImage,
  isImage2dAnchor,
  updateAnchor,
  type AnchorRelation,
  type AnnotatedImageItem
} from "./canvas-items";
import type { Transaction, TransactionEntry } from "./map-transaction";
import { randomUUID } from "node:crypto";
import { t, type TranslationKey } from "../../i18n";
import type { App, Editor, TFile } from "obsidian";
import { addedMermaidBlocks, dropMermaidColors, hasDiagramColors, mermaidLosses } from "../../ai/mermaid-safety";
import { frontmatter } from "../../core/repository-frontmatter";
import { errorMessage } from "../../core/error-message";
import { BRIEF_MAX_CHARS } from "../../core/map-chat-plan";
import {
  canParent,
  clone,
  type MapDocument,
  type MapNode,
  normalizeRelationDescription,
  relationAllowed,
  setTopicRelations,
  type TopicRelation
} from "../../map-model";
import { readKnowledgeRefs } from "./knowledge-refs";
import { ringMemberIds } from "../../map-layout-text";
import { isTopicMarker } from "../../topic-markers";
import { ringMembers } from "./image-ring";
import { imageRoots } from "./image-root";
import { type Note, type NotePatch, topicAppearanceValues, type TopicAppearanceChange } from "../../repository";
import { blockedParts, intakeAiMarkdown, intakeAiMarkdownChecked } from "../../ai/markdown-intake";
import { guardEditedRange, guardGivenMedia, summaryAsText } from "../../ai/markdown-neutralize";
import { inertCode } from "../../core/inert-code";
import { plainPath } from "../../core/repository-names";
import { sanitizeModelTitle } from "../../core/title-safety";
import {
  readAiLocked,
  resolveHypothesisWrite,
  type HypothesisLeaning,
  type HypothesisStrength,
  type TopicKind
} from "../../note-values";
import type { MapChatImages } from "./map-chat";
import type { MapChatCovers } from "./map-chat-types";
import type { MapChatBasis } from "../../core/map-chat-basis";
import { contentHash } from "../../core/content-hash";
import { isMdStale, type MapChatContext, type MapChatTopicHash } from "../../core/map-chat-context";
import { applyMdEdit, guardMapChatWrite, normalizeVaultPath, type MapChatGuardCode } from "../../core/map-chat-guard";
import { aiWriteRefusal } from "./ai-note-write";
import { aiLockBlock, type AiLockOp, type AiLockReason } from "../../core/ai-lock";
import { MAP_CHAT_ANCHOR_PREFIX, MAP_CHAT_NEW_PREFIX, type MapChatAction } from "../../core/steps/map-chat/step";
import type VisualAgentMapPlugin from "../../main";
import { notePictures } from "./research-write";
import { sentenceWithList, withPointsOf } from "../../core/deep-summary";
import { pointsFromMark, pointsFromText } from "../../core/points-from";

/** Sentences of the user that stayed in a card, and what the answer would write without them. */
export interface ChatKept {
  nodeId: string;
  patch: Pick<NotePatch, "summary" | "detail">;
  /** The card as the answer left it ({@link keptKey}): one that has changed since is left alone. */
  seen: string;
}
export const keptKey = (note: Pick<Note, "summary" | "detail">): string =>
  contentHash(`${note.summary}\n${note.detail}`);
const QUOTED_MOST = 40;
const quoted = (sentence: string): string => t("ui.map_chat_unseen_title_0", clipLine(sentence, QUOTED_MOST));
type ChatDone = Extract<ChatOutcome, { status: "done" }>;
/**
 * What the result line says when a text was not stored as the AI wrote it. The next round reads the line too: without it the
 * AI believes that its diagram or picture is there, and makes it again and again. `whole` is the file around an edit: a picture
 * it already shows is not embedded twice.
 */
function storedNote(written: string, stored: string, whole = stored): Pick<ChatDone, "note" | "loud"> {
  const { colors, plain } = mermaidLosses(written, stored);
  const { pictures, code } = blockedParts(written, stored, whole);
  const note = [
    plain ? t("ui.map_chat_diagram_plain_0", plain) : "",
    colors ? t("ui.map_chat_diagram_colors_0", colors) : "",
    pictures ? t("ui.map_chat_pictures_blocked_0", pictures) : "",
    code ? t("ui.map_chat_code_blocked") : ""
  ].join("");
  return note ? { note, ...(plain || pictures || code ? { loud: true } : {}) } : {};
}

/** What the answer wrote, with no picture or tag nobody gave and no code that a plugin would run; what `old` says already stays. */
const asText = (text: string, given: ReadonlySet<string>, old?: string): string =>
  inertCode(guardGivenMedia(text, given, old), old);

/** What one chat action came to: written, skipped with a reason (shown in the chat), or failed. */
export type ChatOutcome =
  | {
      status: "done";
      images?: MapChatImages[];
      /** The cover search the action started: its line follows it. */
      covers?: MapChatCovers;
      skippedCards?: number;
      basis?: MapChatBasis;
      /** A roll-up of the final question was queued for the chain (nothing is started here, and the chain does not end on it). */
      rollup?: boolean;
      note?: string;
      /** Replaces the action's label on the result line (a count of what was really done, not of what was proposed). */
      label?: string;
      /** The line is shown without "View details" (it tells the reader something to wait for). */
      loud?: boolean;
      /** The proofread and picture lines of the research this action ran, as counts (topic chat's research_standard). */
      web?: string[];
      /** The card whose summary was replaced. */
      summaryCard?: string;
      /** The user's own sentences that stayed though the message may have meant them. */
      kept?: ChatKept;
    }
  | {
      status: "skipped" | "failed";
      reason: string;
      created?: boolean;
      /** A failure whose own Notice was already raised: the topic chat's run end does not raise a second one. */
      noticed?: boolean;
      /** The card that kept its summary because the model was not shown all of it. */
      summaryCard?: string;
      kept?: ChatKept;
    };
/** What the writes of one reply have made so far: the real id behind each `ref`, and the cards created, in order. */
export interface ChatRun {
  refs: Map<string, string>;
  /** `ref` of an `add_anchor` of this reply -> the real anchor id it was given (for the `link_anchor`s that name `anchor:<ref>`). */
  anchors?: Map<string, string>;
  created: string[];
  /** The cards that stood on a tab when the reply began to be applied: nothing of them is changed (a tab changes no tree). */
  onTab?: ReadonlySet<string>;
  /** Pictures whose `link_anchor` in this reply marked a new top-level topic as a ring member: their rings are placed at the end. */
  ringImages?: Set<string>;
  /** Per picture with a ring made in this reply: whether it had ring members before the reply, and the members added. */
  ringAdded?: Map<string, { hadRing: boolean; topicIds: string[] }>;
  /** The message this reply answers, in the user's own words: the purpose kept on a picture's root topic. */
  message?: string;
  /** The maps (ids) a card was, or may have been, written to without rebuilding the derived data; one rebuild at the end of the reply does it. */
  ownershipDirty?: Set<string>;
  /** True for a held batch (five cards or more): its cards leave the derived data to the one rebuild at the end. */
  deferRebuild?: boolean;
  /** Cards whose note the reply wrote (or created): their files are part of the reply's undo check. */
  notes?: Set<string>;
  /** Markdown files the reply edited or created (vault paths): part of the reply's undo check. */
  files?: Set<string>;
  /** Where the notes of the cards the reply deleted now are (Unassigned): part of the reply's undo check, as the cards are gone from the map. */
  parked?: Set<string>;
  /** The cards a merge of this reply takes as sources: an appearance asked for them in the same reply goes to the merged card. */
  mergeSourceIds?: Set<string>;
  /** The appearance changes held back for the merged card (not written to the sources, which are parked by the merge). */
  held?: { action: Extract<MapChatAction, { kind: "set_appearance" }>; ids: string[] }[];
}
/** The appearance change a set_appearance action asks for (the topic panel's change shape). */
export const chatAppearanceChange = (
  action: Extract<MapChatAction, { kind: "set_appearance" }>
): TopicAppearanceChange => ({
  ...(action.color ? { color: action.color === "none" ? null : action.color } : {}),
  // Only whitelisted ids are written (V3.3 P1.10b): a retired id that reaches here is dropped, never stored.
  addMarkers: (action.markers ?? []).filter(isTopicMarker),
  removeMarkers: (action.removeMarkers ?? []).filter(id => id === "all" || isTopicMarker(id)),
  addStyles: action.formats ?? [],
  removeStyles: action.removeFormats ?? []
});
/** Codes thrown when the target moved on after the message was sent; the chat line says so in words. */
const CHANGED_CODES = new Set([
  "changed-target",
  "changed-target-identity",
  "changed-configuration",
  "changed-source-identity",
  "changed-source-resolution",
  "missing-target",
  "missing-or-locked-target",
  "target-unavailable",
  "stale-base",
  "base-mismatch",
  "stale-or-cancelled-write",
  "stale-generation"
]);
/**
 * The reason line of a chat action that threw: plain words for an internal code (the code itself stays in the log), the
 * message as it is for a real sentence.
 */
export function chatFailureReason(error: unknown): string {
  const message = errorMessage(error);
  if (!/^[a-z0-9]+(-[a-z0-9]+)+$/.test(message)) return message;
  if (message === "batch-timeout") return t("ui.map_chat_fail_batch_timeout");
  if (CHANGED_CODES.has(message)) return t("ui.map_chat_fail_changed");
  return t("ui.map_chat_fail_unknown");
}
/** Every id and path an action names, wherever it stands in it: an action added later is covered without a list of its fields. */
const named = (value: unknown): string[] =>
  typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(named) : [];
/** The action would change a card that stands on a tab (`onTab`, its card ids). Looking (the camera) and picking cards are no change. */
export function chatTouchesTab(action: MapChatAction, run: ChatRun, nodes: readonly MapNode[]): boolean {
  if (!run.onTab?.size || action.kind === "focus_topic" || action.kind === "select_topics") return false;
  // It leaves out the cards on a tab by itself and names them: the other cards still get their covers.
  if (action.kind === "run_map_action" && action.action === "find_covers") return false;
  const names = new Set(
    named(action).map(name =>
      name.startsWith(MAP_CHAT_NEW_PREFIX) ? run.refs.get(name.slice(MAP_CHAT_NEW_PREFIX.length)) : name
    )
  );
  return nodes.some(node => run.onTab!.has(node.id) && (names.has(node.id) || names.has(node.path)));
}
export const skipped = (key: TranslationKey): ChatOutcome => ({ status: "skipped", reason: t(key) });
const GUARD_REASON: Record<MapChatGuardCode, TranslationKey> = {
  outside_vault: "ui.map_chat_guard_outside_vault",
  config_dir: "ui.map_chat_guard_config_dir",
  not_markdown: "ui.map_chat_guard_not_markdown",
  map_unparseable: "ui.map_chat_guard_map_unparseable",
  map_file: "ui.map_chat_guard_map_file",
  duplicate_identity_key: "ui.map_chat_guard_duplicate_identity_key",
  topic_identity_changed: "ui.map_chat_guard_topic_identity_changed",
  reserved_frontmatter: "ui.map_chat_guard_reserved_frontmatter",
  hypothesis_frontmatter_changed: "ui.map_chat_guard_hypothesis_frontmatter_changed",
  exists: "ui.map_chat_guard_exists",
  no_baseline: "ui.map_chat_guard_no_baseline",
  map_source: "ui.map_chat_guard_map_source",
  living_node_protected: "ui.ai_locked_notice"
};
export const guardSkipped = (code: MapChatGuardCode, editing = false): ChatOutcome =>
  skipped(editing && code === "reserved_frontmatter" ? "ui.map_chat_guard_identity_added" : GUARD_REASON[code]);
export type ChatWriteAction = Exclude<
  MapChatAction,
  {
    kind:
      | "select_topics"
      | "run_map_action"
      | "create_map"
      | "rename_map"
      | "open_map"
      | "ask_topic_kind"
      | "read_md_file"
      | "place_image";
  }
>;
export type ChatWriteBaseline = Pick<
  MapChatContext,
  "mdHashes" | "topicHashes" | "mapSourcePaths" | "bookPlan" | "givenMedia"
>;
export interface ChatWriterPorts {
  // Read from the view each time (never kept), so a view that has moved to another map or been closed is seen as it is now.
  map(): MapDocument | null;
  /** A picture book was asked for: the reply builds its outline (see ChatBookAsk). */
  bookOutline(): boolean;
  path(): string;
  plugin(): Pick<VisualAgentMapPlugin, "repo" | "mermaidSyntax">;
  notes(): Map<string, Note>;
  history(): {
    push(entry: { undo(): Promise<void>; redo(): Promise<void>; label?: string; onBookSave?: OnBookSave }): void;
  };
  isMerging(nodeId: string): boolean;
  /** The card stands on a tab, where nothing is changed from the map. */
  onTab(nodeId: string): boolean;
  relationsEnabled(): boolean;
  topicKindOf(id: string): TopicKind;
  hypothesisLeaningOf(id: string): HypothesisLeaning | undefined;
  hypothesisStrengthOf(id: string): HypothesisStrength | undefined;
  mapChange(change: (map: MapDocument) => void, rebuildDerivedData?: boolean): Promise<void>;
  beginMapTransaction(): Transaction;
  app(): App;
  aiLockReason(
    op: AiLockOp,
    ids: readonly string[],
    fresh?: ReadonlyMap<string, Note>,
    options?: { to?: string | null }
  ): AiLockReason | null;
  /**
   * The canonical Detail step of a research write-back, for the card's own note style; text as it is when the style
   * decides its own sections ("AI suggested"). Resolved before the write so no await sits between its checks and the write.
   */
  canonicalDetailOf(node: MapNode): Promise<(detail: string) => string>;
  freshNotes(): Promise<Map<string, Note>>;
  freshNotesOf(ids: readonly string[]): Promise<Map<string, Note>>;
  topicState(
    id: string,
    fresh?: Note
  ): { title: string; summary: string; detail: string; parentId: string | null } | null;
  addNode(
    parentNode: MapNode | null,
    suggestedTitle?: string,
    rebuildDerivedData?: boolean,
    focus?: boolean,
    kind?: TopicKind,
    keyboardFocus?: boolean,
    hypothesisStart?: { leaning?: HypothesisLeaning; strength?: HypothesisStrength },
    /** The card's summary, written with its note when the note is made. */
    summary?: string,
    /** A final question's brief, written with the note. */
    prompt?: string
  ): Promise<void>;
  /** "discarded": the guarded commit refused the write (the note changed or got locked after the gate); nothing was written. */
  /** `kept` is told what stayed of the user's own sentences. */
  noteChange(node: MapNode, patch: NotePatch, kept?: (kept: KeptOfUser) => void): Promise<"written" | "discarded">;
  moveTopic(node: MapNode, parent: MapNode): Promise<void>;
  removeToUnassignedEntry(node: MapNode, branch: boolean, adopterId?: string): Promise<TransactionEntry | undefined>;
  /** Why the card (or its branch) may not leave the map now: AI is writing one of them. Null when it may. */
  removalHeldBy(node: MapNode, branch: boolean): string | null;
  chatMoveBefore(node: MapNode, parent: MapNode, before: MapNode): Promise<boolean>;
  chatReorderChildren(parent: MapNode, ids: string[]): Promise<void>;
  arrangeAll(map: MapDocument): void;
  /** Folds or unfolds a card the way its own button does. */
  setFolded(id: string, folded: (node: MapNode) => boolean): Promise<void>;
  focusNode(target: MapNode): void;
  flushChatRender(): void;
  readChatFile(path: string): Promise<{ file: TFile; text: string; editor: Editor | null } | null>;
  chatFileText(path: string): Promise<string | null>;
  chatUndoRefusal(): Error;
  chatReadableNow(key: string): Promise<boolean>;
  /** An attached file the chat may only read: attached, not a chip of this message, and outside the map folder. */
  attachedReadOnly(key: string, baseline: object): boolean;
  noteChatOwnFile(path: string, text: string, created: boolean): void;
  /** The vault file at `path`, or null when there is none (or it is not a file). */
  fileOf(path: string): TFile | null;
  /** Writes an `edit_book_plan` reply to the cards of the book plan under review (see book-plan-chat.ts). */
  applyBookPlanEdit(
    action: Extract<MapChatAction, { kind: "edit_book_plan" }>,
    baseline: Pick<MapChatContext, "bookPlan">
  ): Promise<ChatOutcome>;
  /** Writes an `edit_book_thread` reply to the root note's thread lines. */
  applyBookThreadEdit(
    action: Extract<MapChatAction, { kind: "edit_book_thread" }>,
    baseline: Pick<MapChatContext, "bookPlan">
  ): Promise<ChatOutcome>;
  /** Applies an `edit_book_structure` reply through the book run (never the generic map writer). */
  applyBookStructureEdit(
    action: Extract<MapChatAction, { kind: "edit_book_structure" }>,
    baseline: Pick<MapChatContext, "bookPlan">
  ): Promise<ChatOutcome>;
}
/** A final question's brief was refused by the guarded write (the note changed since it was read); thrown inside the transaction so nothing of the action stays. */
class BriefDiscarded extends Error {}

/** Writes the actions of a map chat reply (one action at a time) to the map and the vault; the view keeps the loop and the undo step. */
export class ChatActionWriter {
  constructor(private readonly ports: ChatWriterPorts) {}
  private get map(): MapDocument | null {
    return this.ports.map();
  }
  private get path(): string {
    return this.ports.path();
  }
  private get plugin(): ReturnType<ChatWriterPorts["plugin"]> {
    return this.ports.plugin();
  }
  private get notes(): Map<string, Note> {
    return this.ports.notes();
  }
  private get history(): ReturnType<ChatWriterPorts["history"]> {
    return this.ports.history();
  }
  /**
   * The kind to write on the root a new card belongs to: a book's outline from its first card on (a new root, or the first card under a
   * title whose note is empty; never on a map that has a book), a root made for a question. Undefined: nothing to write.
   */
  private newTreeKind(parent: MapNode | null, created: string, question: boolean): MapNode["treeKind"] {
    const map = this.map;
    const first =
      !parent ||
      (!parent.parentId &&
        !parent.treeKind &&
        !this.notes.get(parent.id)?.detail.trim() &&
        !map?.nodes.some(node => node.parentId === parent.id && node.id !== created));
    const hasBook = !map || map.bookPipeline !== undefined || map.nodes.some(node => node.treeKind === "book");
    if (first && !hasBook && this.ports.bookOutline()) return "book";
    return !parent && question ? "analysis" : undefined;
  }
  private get app(): App {
    return this.ports.app();
  }
  async write(
    action: Exclude<
      MapChatAction,
      {
        kind:
          | "select_topics"
          | "run_map_action"
          | "create_map"
          | "rename_map"
          | "open_map"
          | "ask_topic_kind"
          | "read_md_file"
          | "place_image";
      }
    >,
    baseline: ChatWriteBaseline,
    same: () => boolean,
    run: ChatRun
  ): Promise<ChatOutcome> {
    const hashes = baseline.mdHashes;
    // The map may have got another name since the message went out: what was sent then, and what may only be read, is looked up where it is now.
    for (const [path, hash] of Object.entries(hashes)) hashes[presentPath(this.app.vault, path)] ??= hash;
    const readOnlyPaths = baseline.mapSourcePaths?.map(path => presentPath(this.app.vault, path));
    // The picture addresses the program gave this turn; a baseline without any gives none (every web picture is written as text).
    const given = baseline.givenMedia ?? new Set<string>();
    // The shared AI write gate, owner part: the reply still writes to the map it was asked on.
    if (aiWriteRefusal({ owned: same() }) || !this.map) return skipped("ui.map_chat_skip_map_changed");
    const nodeOf = (id: string): MapNode | undefined => this.map?.nodes.find(item => item.id === id);
    const gone = skipped("ui.map_chat_skip_topic_gone");
    const done: ChatOutcome = { status: "done" };
    if (action.kind === "edit_book_plan") return this.ports.applyBookPlanEdit(action, baseline);
    if (action.kind === "edit_book_thread") return this.ports.applyBookThreadEdit(action, baseline);
    if (action.kind === "edit_book_structure") return this.ports.applyBookStructureEdit(action, baseline);
    const configDir = this.app.vault.configDir;
    /** The real id behind an id of the reply; null when it names a card of this reply that was never created. */
    const real = (id: string): string | null =>
      id.startsWith(MAP_CHAT_NEW_PREFIX) ? (run.refs.get(id.slice(MAP_CHAT_NEW_PREFIX.length)) ?? null) : id;
    /** A card whose note is one of the map's data sources must not be rewritten through the card (same rule and reason as the file actions). */
    const sourceFileRefusal = (node: MapNode): ChatOutcome | null => {
      const verdict = guardMapChatWrite({
        kind: "edit",
        path: node.path,
        newContent: "",
        knownHashes: hashes,
        readOnlyPaths,
        configDir
      });
      return !verdict.ok && verdict.code === "map_source" ? guardSkipped(verdict.code) : null;
    };
    // AI lock: the real guard of the chat is here, on apply (a confirmation that comes later is checked again here).
    const locked = await this.chatLockSkip(action, real);
    if (locked) return locked;
    switch (action.kind) {
      case "add_child": {
        // An empty parent is a new root card.
        let parent: MapNode | null = null;
        if (action.parentId) {
          const parentId = real(action.parentId);
          if (parentId === null) return skipped("ui.map_chat_skip_parent_missing");
          parent = nodeOf(parentId) ?? null;
          if (!parent) return gone;
          if (this.ports.isMerging(parent.id)) return skipped("ui.map_chat_skip_merge_locked");
        }
        if (!same()) return skipped("ui.map_chat_skip_map_changed");
        const items = this.map.canvasItems ?? [];
        const image = action.imageId ? findAnchorableImage(items, action.imageId) : undefined;
        if (action.imageId && !image) return skipped("ui.map_chat_skip_image_gone");
        const roots = imageRoots(items, this.map.nodes);
        // A picture stands for one topic: one that got its root since the message was sent keeps it.
        if (image && roots.has(image.id)) return skipped("ui.map_chat_skip_topic_changed");
        // A child of a picture's root is a part: it is placed around the picture when the reply ends.
        const ringOf = parent ? [...roots].find(([, rootId]) => rootId === parent.id)?.[0] : undefined;
        const hadRing = ringMembers(items, this.map.nodes).some(member => member.imageId === (image?.id ?? ringOf));
        const before = new Set(this.map.nodes.map(item => item.id));
        // The derived data (every map is read for it) is rebuilt once, when the reply ends, not after each card; marked first so
        // a card that was written before the action failed is covered too.
        if (run.deferRebuild) (run.ownershipDirty ??= new Set()).add(this.map.id);
        // The type is written when the note is created, like "+ Topic" of that type (the parser dropped it on an AIM map).
        // Its leaning and strength go in the same creation (initial values), not a write after it.
        const summary = action.summary === undefined ? undefined : summaryAsText(asText(action.summary, given));
        const question = action.question === undefined ? undefined : asText(action.question, given);
        await this.ports.addNode(
          parent,
          sanitizeModelTitle(action.title),
          !run.deferRebuild,
          false,
          action.topicKind ?? "topic",
          false,
          { leaning: action.leaning, strength: action.strength },
          summary,
          // A picture's purpose is the user's own message, never text the model wrote after looking at the picture.
          image ? run.message?.trim().slice(0, BRIEF_MAX_CHARS) : question
        );
        const created = this.map?.nodes.find(item => !before.has(item.id));
        if (!created) return skipped("ui.map_chat_skip_unavailable");
        run.created.push(created.id);
        run.notes?.add(created.id);
        if (action.ref) run.refs.set(action.ref, created.id);
        // A root made for a question is a question tree: marked here, before any card is added under it, so those lay out as one.
        // The same step as the picture root below, so the reply's one undo step takes the mark back with the card.
        // The outline of a book is the book's own tree from its first card on: the book then grows no second one.
        const mark = image ? undefined : this.newTreeKind(parent, created.id, !!action.question);
        if (mark)
          await this.ports.mapChange(map => {
            const root = map.nodes.find(item => item.id === (parent ?? created).id);
            if (root) root.treeKind = mark;
          }, false);
        if (image)
          await this.ports.mapChange(map => {
            // A plain picture gets its card too: it is converted in the same step.
            map.canvasItems = convertToAnnotatedImage(map.canvasItems ?? [], image.id).map(item => {
              if (!isAnnotatedImage(item) || item.id !== image.id) return item;
              // `relations` stays after `topicId`, the order Map.md is read back in: another order looks like an outside edit and clears the undo history.
              const { relations, ...head } = item;
              return { ...head, topicId: created.id, ...(relations ? { relations } : {}) };
            });
          }, false);
        const ringId = image?.id ?? ringOf;
        if (ringId) {
          (run.ringImages ??= new Set()).add(ringId);
          const added = ((run.ringAdded ??= new Map()).get(ringId) ?? { hadRing, topicIds: [] }) as {
            hadRing: boolean;
            topicIds: string[];
          };
          if (!image) added.topicIds.push(created.id);
          run.ringAdded.set(ringId, added);
        }
        const drawn = storedNote(
          `${action.summary ?? ""}\n${action.question ?? ""}`,
          `${summary ?? ""}\n${question ?? ""}`
        );
        return { status: "done", ...drawn };
      }
      case "set_topic_kind":
        return this.chatSetTopicKind(action, real, run, baseline, sourceFileRefusal);
      case "add_relation":
      case "remove_relation":
        return this.chatChangeRelation(action, real);
      case "add_anchor":
      case "link_anchor":
        return this.chatChangeAnchor(action, real, run);
      case "move_anchor":
        return this.chatMoveAnchor(action);
      case "set_image_note":
        return this.chatSetImageNote(action);
      case "set_appearance":
        return this.chatSetAppearance(action, real, run);
      case "collapse_topic":
      case "expand_topic": {
        this.ports.flushChatRender();
        const id = real(action.nodeId);
        if (id === null) return skipped("ui.map_chat_skip_parent_missing");
        const node = nodeOf(id);
        if (!node) return gone;
        if (!this.map.nodes.some(item => item.parentId === node.id)) return skipped("ui.map_chat_skip_no_children");
        const collapsed = action.kind === "collapse_topic";
        if (!!node.collapsed === collapsed) return done;
        await this.ports.setFolded(node.id, () => collapsed);
        return done;
      }
      case "auto_layout":
        // The layout measures the cards, so a held repaint comes first.
        this.ports.flushChatRender();
        await this.ports.mapChange(map => {
          this.ports.arrangeAll(map);
        }, false);
        return done;
      case "focus_topic": {
        this.ports.flushChatRender();
        const id = real(action.nodeId);
        if (id === null) return skipped("ui.map_chat_skip_parent_missing");
        const node = nodeOf(id);
        if (!node) return gone;
        this.ports.focusNode(node);
        return done;
      }
      case "rename_topic":
      case "update_summary":
      case "edit_topic_note": {
        const node = nodeOf(action.nodeId);
        if (!node) return gone;
        const sourceRefusal = sourceFileRefusal(node);
        if (sourceRefusal) return sourceRefusal;
        // Model-written note body: same allow-list and parser check as an AI task result (a manual edit never comes here).
        // Done before the merge and stale checks so no await sits between the stale check and the write.
        const detail =
          action.kind === "edit_topic_note"
            ? await intakeAiMarkdownChecked(
                action.detail,
                // The same canonical Detail as a research write-back; the images are deduped inside the new text only,
                // as a research that rewrites the note does (the old Detail is replaced, so its images are not "seen").
                {
                  kind: "chat-topic-detail",
                  compose: await this.ports.canonicalDetailOf(node),
                  pictures: notePictures(this.plugin.repo, node.path, this.notes.get(node.id)?.detail ?? "")
                },
                this.plugin.mermaidSyntax
              )
            : "";
        if (this.ports.isMerging(node.id)) return skipped("ui.map_chat_skip_merge_locked");
        const changed = await this.chatTopicStale(node.id, baseline.topicHashes, action.kind === "edit_topic_note");
        if (changed) return changed;
        // A summary is replaced whole: what the model did not read would be lost without anyone knowing.
        if (action.kind === "update_summary" && baseline.topicHashes[node.id]?.summaryUnseen)
          return { status: "skipped", reason: t("ui.map_chat_skip_summary_not_seen"), summaryCard: node.id };
        // The shared AI write gate on the card as the vault has it now (the stale check above read it again): a lock set
        // since the lock check is refused.
        const now = this.notes.get(node.id);
        if (aiWriteRefusal({ owned: true, aiLocked: now?.aiLocked === true })) return skipped("ui.ai_locked_notice");
        const said = run.message ?? "";
        const pointsStay = action.kind === "update_summary" && baseline.topicHashes[node.id]?.pointsUnseen;
        const sentence = action.kind === "update_summary" ? action.summary : "";
        const summary = pointsStay ? withPointsOf(now?.summary ?? "", sentence) : sentence;
        if (action.kind === "update_summary" && now && summaryAtRisk(now, summary, said))
          return {
            status: "skipped",
            reason: t("ui.map_chat_skip_summary_yours"),
            kept: { nodeId: node.id, patch: { summary }, seen: keptKey(now) }
          };
        run.notes?.add(node.id);
        // A picture the card shows already stays when the model writes the whole text again.
        const stored =
          action.kind === "update_summary"
            ? summaryAsText(asText(summary, given, now?.summary), summaryWhoseTagsStay(now))
            : asText(detail, given, now?.detail);
        let kept: KeptOfUser | undefined;
        const written = await this.ports.noteChange(
          node,
          action.kind === "rename_topic"
            ? { title: sanitizeModelTitle(action.title) }
            : action.kind === "update_summary"
              ? {
                  summary: stored,
                  // The same words again are still whoever's they were.
                  ...(stored === now?.summary ? {} : { aiDetail: "result" as const, userSaid: said }),
                  // Points the chat writes for a card with a text are points of that text: nothing else has to write them, no page of a book says them again.
                  ...(now &&
                  !keepsTheirPoints(now, stored) &&
                  (pointsFromText(now) || (now.detail.trim() && summary !== now.summary)) &&
                  sentenceWithList(stored)
                    ? { pointsFrom: pointsFromMark(stored, now.detail) }
                    : {})
                }
              : { detail: stored, aiDetail: "rewrite", userSaid: said },
          found => (kept = found)
        );
        if (written === "discarded") return skipped("ui.map_chat_skip_stale");
        await this.chatTopicAccept(node.id, baseline.topicHashes);
        const { note = "", ...rest } = this.keptOutcome(node, kept);
        const wrote = action.kind === "edit_topic_note" ? action.detail : summary;
        const drawn = storedNote(wrote, stored);
        const lineNote = (drawn.note ?? "") + note;
        return {
          status: "done",
          ...(action.kind === "update_summary" ? { summaryCard: node.id } : {}),
          ...drawn,
          ...rest,
          ...(lineNote ? { note: lineNote } : {})
        };
      }
      case "move_topic": {
        const node = nodeOf(action.nodeId);
        const parentId = real(action.newParentId);
        if (parentId === null) return skipped("ui.map_chat_skip_parent_missing");
        const parent = nodeOf(parentId);
        if (!node || !parent) return gone;
        // The move rewrites the derived "Parent topic" / "Child topics" lines of the moved card and of both parents: a data source
        // among them would be rewritten, so the move is refused (the map file alone changes otherwise).
        const oldParent = node.parentId ? nodeOf(node.parentId) : undefined;
        for (const touched of [node, parent, oldParent]) {
          const sourceRefusal = touched ? sourceFileRefusal(touched) : null;
          if (sourceRefusal) return sourceRefusal;
        }
        if (this.ports.isMerging(node.id) || this.ports.isMerging(parent.id))
          return skipped("ui.map_chat_skip_merge_locked");
        const changed = await this.chatTopicStale(node.id, baseline.topicHashes);
        if (changed) return changed;
        if (!canParent(this.map.nodes, node.id, parent.id)) return skipped("ui.map_chat_skip_cycle");
        if (action.beforeId) {
          const beforeId = real(action.beforeId);
          if (beforeId === null) return skipped("ui.map_chat_skip_parent_missing");
          const before = nodeOf(beforeId);
          if (!before) return gone;
          // The moved card becomes a direct child, so only a direct child of the parent can stand behind it.
          if (before.id === node.id || before.parentId !== parent.id || before.afterTextId)
            return skipped("ui.map_chat_skip_not_sibling");
          if (!(await this.ports.chatMoveBefore(node, parent, before))) return skipped("ui.map_chat_skip_not_sibling");
        } else await this.ports.moveTopic(node, parent);
        await this.chatTopicAccept(node.id, baseline.topicHashes);
        return done;
      }
      case "reorder_topics": {
        const parentId = real(action.parentId);
        const ids = action.nodeIds.map(id => real(id));
        if (parentId === null || ids.some(id => id === null)) return skipped("ui.map_chat_skip_parent_missing");
        const parent = nodeOf(parentId);
        const kids = ids.map(id => nodeOf(id!));
        if (!parent || kids.some(kid => !kid)) return gone;
        if (this.ports.isMerging(parent.id) || kids.some(kid => this.ports.isMerging(kid!.id)))
          return skipped("ui.map_chat_skip_merge_locked");
        // Topics after a text block and direct children are not siblings of each other: a mixed list orders nothing.
        if (kids.some(kid => kid!.parentId !== parent.id || kid!.afterTextId !== kids[0]!.afterTextId))
          return skipped("ui.map_chat_skip_not_sibling");
        await this.ports.chatReorderChildren(parent, ids as string[]);
        return done;
      }
      case "delete_topic": {
        const node = nodeOf(action.nodeId);
        if (!node) return gone;
        const sourceRefusal = sourceFileRefusal(node);
        if (sourceRefusal) return sourceRefusal;
        if (this.ports.isMerging(node.id)) return skipped("ui.map_chat_skip_merge_locked");
        // Before the check for a changed card: what the AI writes there now changes it too, and "send it again" would not help.
        const busy = this.ports.removalHeldBy(node, action.branch);
        if (busy) return { status: "skipped", reason: busy };
        const changed = await this.chatTopicStale(node.id, baseline.topicHashes);
        if (changed) return changed;
        const removed = await this.ports.removeToUnassignedEntry(node, action.branch);
        for (const path of removed?.parkedPaths?.() ?? []) run.parked?.add(path);
        // Removing a card alone sets its children's parent to null (removeNodes, map-model.ts): that is this reply's own change.
        if (removed)
          for (const seen of Object.values(baseline.topicHashes)) if (seen.parentId === node.id) seen.parentId = null;
        return done;
      }
      case "edit_md_file": {
        const path = this.newFilePath(action.path);
        // Path rules first, so a refused place is named as such rather than as a missing or stale file.
        const early = guardMapChatWrite({
          kind: "edit",
          path,
          newContent: "",
          knownHashes: hashes,
          readOnlyPaths,
          configDir
        });
        if (!early.ok) return guardSkipped(early.code);
        // An attached file outside the map folder is read-only (the chip of this very message keeps its old rules).
        const editKey = normalizeVaultPath(path);
        if (editKey && this.ports.attachedReadOnly(editKey, baseline))
          return skipped("ui.map_chat_skip_attached_read_only");
        let source = await this.ports.readChatFile(path);
        if (!source) return skipped("ui.map_chat_skip_file_missing");
        // A card of any map under a locked one (the note of this map's own cards is refused before).
        if (editKey && (await this.plugin.repo.lockedAbove(editKey))) return skipped("ui.ai_locked_notice");
        if (isMdStale(hashes, path, source.text)) return skipped("ui.map_chat_skip_stale");
        // The colours of a new diagram go. Those of one the edit works on are the user's: it is judged as it is, below.
        let replace = hasDiagramColors(action.find) ? action.replace : dropMermaidColors(action.replace);
        // Words written into a card's summary or preview: a tag in them would hide what follows it. A tag of the replaced
        // words stays unless the AI wrote that summary.
        const region = summaryRegion(source.text),
          found = source.text.indexOf(action.find);
        if (region && found >= 0 && found < region.to && found + action.find.length > region.from) {
          const aiWords = aiWordsIn(path, source.text);
          replace = summaryAsText(replace, oldWordsKept(source.text, found, found + action.find.length, aiWords));
        }
        const raw = applyMdEdit(source.text, action.find, replace);
        if (raw === null) return skipped("ui.map_chat_skip_find_failed");
        // A line the replacement starts with an inline tag gets a harmless lead; fence and frontmatter state come from the
        // text after the edit, and only the inserted range changes. Checks, the write and the undo entry all use this result.
        const at = source.text.indexOf(action.find);
        // An image the rest of the file already has (outside the replaced text) is not embedded again by the edit.
        const tail = source.text.length - at - action.find.length;
        // Only the paragraphs the edit touches are judged for pictures; the rest of the user's file stays byte-identical.
        const taken = intakeAiMarkdown(raw, {
          kind: "chat-file-edit",
          at,
          insertedLength: replace.length,
          tail
        });
        let next = guardEditedRange(taken, at, Math.max(at, taken.length - tail), given, source.text);
        // An edit the guard would have to change outside its own text (a picture, tag or definition that reaches into it) is not made.
        if (next === null) return skipped("ui.map_chat_skip_edit_reaches_outside");
        // Only the mermaid blocks the edit adds are judged (allow-list, then parser); what the note already had stays as it is.
        const added = addedMermaidBlocks(source.text, next);
        if (added.some(block => block.unsafe)) return skipped("ui.map_chat_skip_unsafe_mermaid");
        const check = this.plugin.mermaidSyntax;
        const codes = added.flatMap(block => (block.code?.trim() ? [block.code] : []));
        if (check && codes.length) {
          for (const code of codes) {
            const syntax = await check(code);
            if (syntax === "invalid") return skipped("ui.map_chat_skip_invalid_mermaid");
            if (syntax === "unavailable") {
              console.warn("Visual Agent Map edit mermaid unchecked");
              break;
            }
          }
          // The editor branch has no race check at the write, so the file is read again after the wait.
          const again = await this.ports.readChatFile(path);
          if (!again || again.text !== source.text) return skipped("ui.map_chat_skip_stale");
          source = again;
        } else if (added.some(block => block.code?.trim())) {
          console.warn("Visual Agent Map edit mermaid unchecked");
        }
        const verdict = guardMapChatWrite({
          kind: "edit",
          path,
          oldContent: source.text,
          newContent: next,
          parseFrontmatter: frontmatter,
          knownHashes: hashes,
          readOnlyPaths,
          configDir
        });
        if (!verdict.ok) return guardSkipped(verdict.code, true);
        let kept: KeptOfUser | undefined;
        next = this.plugin.repo.userWords.inEdit(source.file.path, source.text, next, {
          said: run.message ?? "",
          kept: found => (kept = found)
        });
        next = settledCard(this.app, source.file.path, next, source.text);
        const card = this.map?.nodes.find(item => movedPaths.same(item.path, editKey));
        const edited = async (): Promise<ChatOutcome> => {
          const drawn = storedNote(action.replace, next.slice(at, next.length - tail), next);
          if (!card || !kept) return { status: "done", ...drawn };
          await this.chatTopicNow(card.id);
          const { note = "", ...rest } = this.keptOutcome(card, kept);
          return {
            status: "done",
            ...drawn,
            ...rest,
            ...(drawn.note || note ? { note: (drawn.note ?? "") + note } : {})
          };
        };
        if (source.editor) {
          // The dedupe can drop a line whose newline belongs to the tail; then the changed range is found from the two texts,
          // so the editor ends up exactly as `next`, which the undo entry compares against.
          const before = source.editor.getValue();
          const after = editedCard(this.app, source.file.path, next);
          let from = at;
          let to = at + action.find.length;
          let inserted = next.slice(at, next.length - tail);
          if (!(
            before === source.text &&
            next.startsWith(before.slice(0, at)) &&
            next.endsWith(before.slice(before.length - tail)) &&
            next.length >= at + tail
          )) {
            const limit = Math.min(before.length, after.length);
            from = 0;
            while (from < limit && before.charCodeAt(from) === after.charCodeAt(from)) from++;
            let rest = 0;
            while (
              rest < limit - from &&
              before.charCodeAt(before.length - 1 - rest) === after.charCodeAt(after.length - 1 - rest)
            )
              rest++;
            to = before.length - rest;
            inserted = after.slice(from, after.length - rest);
          }
          source.editor.replaceRange(inserted, source.editor.offsetToPos(from), source.editor.offsetToPos(to));
          this.recordChatFileEdit(source.file.path, source.text, next, run);
          if (editKey) hashes[editKey] = contentHash(next);
          return edited();
        }
        let raced = false;
        await cardVault(this.app).process(source.file, current => {
          // The file moved on between the check and the write: leave it as it is.
          if (current !== source.text) {
            raced = true;
            return current;
          }
          return next;
        });
        if (raced) return skipped("ui.map_chat_skip_stale");
        this.recordChatFileEdit(source.file.path, source.text, next, run);
        // A later action of this reply edits on top of this write, not against the text that was sent.
        if (editKey) hashes[editKey] = contentHash(next);
        return edited();
      }
      case "create_md_file": {
        const path = this.newFilePath(action.path);
        const key = normalizeVaultPath(path);
        const exists = key ? !!this.app.vault.getAbstractFileByPath(key) : false;
        // Model-written file: same allow-list and parser check as an AI task result.
        const content = asText(
          await intakeAiMarkdownChecked(action.content, { kind: "chat-new-file" }, this.plugin.mermaidSyntax),
          given
        );
        const verdict = guardMapChatWrite({
          kind: "create",
          path,
          newContent: content,
          parseFrontmatter: frontmatter,
          exists,
          readOnlyPaths,
          configDir
        });
        // An existing file inside the map folder is not created again (the model sees this text next round): a file this chat
        // wrote is read and then edited; any other one cannot be read here (read_md_file only reads own files), so a new name is asked.
        const mapFolder = this.path.slice(0, Math.max(0, this.path.lastIndexOf("/")));
        if (!verdict.ok && verdict.code === "exists" && mapFolder && key?.startsWith(`${mapFolder}/`))
          return skipped(
            (await this.ports.chatReadableNow(key))
              ? "ui.map_chat_guard_exists_in_map"
              : "ui.map_chat_guard_exists_not_own"
          );
        if (!verdict.ok || !key) return guardSkipped(verdict.ok ? "outside_vault" : verdict.code);
        const folders = key.split("/").slice(0, -1);
        for (let depth = 1; depth <= folders.length; depth++) {
          const folder = folders.slice(0, depth).join("/");
          if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
        }
        await this.app.vault.create(key, content);
        this.recordChatFileCreate(key, content, run);
        // A file this reply created can be edited by a later action of the same reply.
        hashes[key] = contentHash(content);
        return { status: "done", ...storedNote(action.content, content) };
      }
    }
  }
  /**
   * set_appearance: the colour, markers and styles of every target in one step, with the topic panel's rules (one colour,
   * one text size; unknown frontmatter values stay). Only the notes whose appearance
   * really changes are written; Map.md changes only its viewport. A card of an AIM map (or an AIM card) has none and is skipped.
   */
  async chatSetAppearance(
    action: Extract<MapChatAction, { kind: "set_appearance" }>,
    real: (id: string) => string | null,
    run?: ChatRun
  ): Promise<ChatOutcome> {
    if (!this.map || !this.ports.relationsEnabled()) return skipped("ui.map_chat_skip_unavailable");
    const nodes = action.nodeIds
      .map(id => real(id))
      .map(id => (id ? this.map?.nodes.find(node => node.id === id) : undefined))
      .filter((node): node is MapNode => !!node);
    if (!nodes.length) return skipped("ui.map_chat_skip_topic_gone");
    const editableAll = nodes.filter(node => this.notes.get(node.id));
    if (!editableAll.length) return skipped("ui.map_chat_skip_unavailable");
    if (editableAll.some(node => this.ports.isMerging(node.id))) return skipped("ui.map_chat_skip_merge_locked");
    // A card this reply merges is not coloured itself (the merge moves it to Unassigned): the merge applies the change to the
    // merged card instead. The ones not merged are written as usual.
    const heldIds = run?.mergeSourceIds ? editableAll.filter(node => run.mergeSourceIds?.has(node.id)) : [];
    if (heldIds.length) run?.held?.push({ action, ids: heldIds.map(node => node.id) });
    const editable = editableAll.filter(node => !heldIds.includes(node));
    // Named cards that are gone, belong to an AIM map or have no note are left out; the line says how many.
    const skippedCards =
      new Set(action.nodeIds.map(id => real(id) ?? id)).size - new Set(editableAll.map(node => node.id)).size;
    const done = (): ChatOutcome => (skippedCards > 0 ? { status: "done", skippedCards } : { status: "done" });
    const change = chatAppearanceChange(action);
    if (!editable.length) return done();
    const transaction = this.ports.beginMapTransaction();
    let changes = 0;
    for (const node of editable) {
      const note = this.notes.get(node.id);
      // The card's shown values decide whether anything changes (the write itself reads the note again).
      const shown = {
        "topic-color": note?.color,
        "topic-markers": note?.markers ?? [],
        "topic-style": note?.style ?? []
      };
      if (!Object.keys(topicAppearanceValues(shown, change)).length) continue;
      changes++;
      run?.notes?.add(node.id);
      transaction.rewriteNote(node.path, (path, _attachment, scoped) => scoped.writeTopicAppearance(path, change));
    }
    if (!changes) return done();
    const viewport = clone(this.map.viewport);
    const entry = await transaction
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
      })
      .commit({ deferRebuild: true, label: t("ui.topic_appearance") });
    // Inside a reply this joins the reply's one undo step (see applyMapChatActions).
    this.history.push(entry);
    return done();
  }
  /**
   * add_relation / remove_relation: the same Map.md write as a relation added or removed by hand (`addRelation`,
   * `removeRelation`), checked again on the map being edited with the same rule (`relationAllowed`): a self link, a second
   * relation on a pair and a derivation or prerequisite cycle are refused. Never on an AIM map or an AIM card.
   */
  private async chatChangeRelation(
    action: Extract<MapChatAction, { kind: "add_relation" | "remove_relation" }>,
    real: (id: string) => string | null
  ): Promise<ChatOutcome> {
    if (!this.map || !this.ports.relationsEnabled()) return skipped("ui.map_chat_skip_unavailable");
    const fromId = real(action.fromId),
      toId = real(action.toId);
    if (fromId === null || toId === null) return skipped("ui.map_chat_skip_parent_missing");
    // An end is a card of this map or (adding only) one of its knowledge references, never both ends references (V3.3 P4.4).
    const endsOf = (map: MapDocument): { gone: boolean; bothRefs: boolean } => {
      const refIds = new Set(readKnowledgeRefs(map).map(ref => ref.id));
      const kinds = [fromId, toId].map(id =>
        map.nodes.some(node => node.id === id) ? "card" : refIds.has(id) ? "ref" : "gone"
      );
      return { gone: kinds.includes("gone"), bothRefs: kinds[0] === "ref" && kinds[1] === "ref" };
    };
    const early0 = endsOf(this.map);
    if (early0.gone) return skipped("ui.map_chat_skip_topic_gone");
    if (early0.bothRefs) return skipped("ui.map_chat_skip_relation_not_allowed");
    const pair = (link: TopicRelation): boolean =>
      (link.from === fromId && link.to === toId) || (link.from === toId && link.to === fromId);
    const link: TopicRelation = {
      kind: action.kind === "add_relation" ? action.relationKind : "related",
      from: fromId,
      to: toId
    };
    /** Why the change cannot be made on `list`; null when it can. */
    const refusal = (list: readonly TopicRelation[]): TranslationKey | null =>
      action.kind === "remove_relation"
        ? list.some(pair)
          ? null
          : "ui.map_chat_skip_relation_missing"
        : relationAllowed(list, link)
          ? null
          : "ui.map_chat_skip_relation_not_allowed";
    // Checked on the map on screen first (nothing is written for a refused one), then again inside the write.
    const early = refusal(this.map.topicRelations ?? []);
    if (early) return skipped(early);
    const box: { refused: TranslationKey | null } = { refused: null };
    await this.ports.mapChange(map => {
      const list = map.topicRelations ?? [];
      // The write is checked again on the map being edited: a reference may have been removed since.
      const now = endsOf(map);
      box.refused =
        action.kind === "add_relation" && now.gone
          ? "ui.map_chat_skip_topic_gone"
          : now.bothRefs
            ? "ui.map_chat_skip_relation_not_allowed"
            : refusal(list);
      if (box.refused) return;
      if (action.kind === "remove_relation") {
        setTopicRelations(
          map,
          list.filter(item => !pair(item))
        );
        return;
      }
      const description = action.description ? normalizeRelationDescription(inertCode(action.description)) : undefined;
      setTopicRelations(map, [...list, description ? { ...link, description } : link]);
    }, false);
    return box.refused ? skipped(box.refused) : { status: "done" };
  }
  /** Where a file the answer names is: a new one gets a name with no code in it, so the same reply finds it there again. */
  private newFilePath(path: string): string {
    const key = normalizeVaultPath(path);
    return key && this.app.vault.getAbstractFileByPath(key) ? path : plainPath(path);
  }
  /**
   * add_anchor / link_anchor: the same Map.md write as an anchor placed or linked by hand (`addAnchor`, `addAnchorRelation`),
   * checked again against the map being edited, so a picture that was deleted, turned back into an ordinary one, already full or
   * a pair that already has a relation skips only that item. The anchor id is made here (never taken from the reply) and does not
   * collide with a card or an anchor of the picture. Never on an AIM map.
   */
  private async chatChangeAnchor(
    action: Extract<MapChatAction, { kind: "add_anchor" | "link_anchor" }>,
    real: (id: string) => string | null,
    run: ChatRun
  ): Promise<ChatOutcome> {
    if (!this.map || !this.ports.relationsEnabled()) return skipped("ui.map_chat_skip_unavailable");
    const items = this.map.canvasItems ?? [];
    // A plain picture takes its first anchor too: the write below converts it, in the same step.
    const image = findAnchorableImage(items, action.imageId);
    if (!image) return skipped("ui.map_chat_skip_image_gone");
    if (action.kind === "add_anchor") {
      if (image.anchors.length >= ANCHOR_LIMIT) return skipped("ui.map_chat_skip_anchor_limit");
      const taken = new Set([...this.map.nodes.map(node => node.id), ...image.anchors.map(anchor => anchor.id)]);
      let anchorId: string;
      do anchorId = `anc-${randomUUID().slice(0, 8)}`;
      while (taken.has(anchorId));
      const box: { refused: TranslationKey | null } = { refused: null };
      await this.ports.mapChange(map => {
        const current = findAnchorableImage(map.canvasItems ?? [], action.imageId);
        if (!current) box.refused = "ui.map_chat_skip_image_gone";
        else if (current.anchors.length >= ANCHOR_LIMIT) box.refused = "ui.map_chat_skip_anchor_limit";
        else
          map.canvasItems = addAnchor(convertToAnnotatedImage(map.canvasItems ?? [], action.imageId), action.imageId, {
            id: anchorId,
            at: { kind: "image-2d", x: action.x, y: action.y },
            ...(action.note ? { note: inertCode(action.note) } : {})
          });
      }, false);
      if (box.refused) return skipped(box.refused);
      (run.anchors ??= new Map()).set(action.ref, anchorId);
      return { status: "done" };
    }
    const anchorId = action.anchorId.startsWith(MAP_CHAT_ANCHOR_PREFIX)
      ? run.anchors?.get(action.anchorId.slice(MAP_CHAT_ANCHOR_PREFIX.length))
      : action.anchorId;
    // An anchor of this reply that was never placed (skipped) has nothing to link.
    if (!anchorId || !image.anchors.some(anchor => anchor.id === anchorId))
      return skipped("ui.map_chat_skip_anchor_gone");
    const nodeId = real(action.nodeId);
    if (nodeId === null) return skipped("ui.map_chat_skip_parent_missing");
    if (!this.map.nodes.some(node => node.id === nodeId)) return skipped("ui.map_chat_skip_topic_gone");
    const link: AnchorRelation = {
      kind: action.relationKind,
      from: anchorId,
      to: nodeId,
      ...(action.description ? { description: inertCode(action.description) } : {})
    };
    if (!anchorRelationAllowed(image, link)) return skipped("ui.map_chat_skip_relation_not_allowed");
    const box: { refused: TranslationKey | null; ring: boolean; hadRing: boolean } = {
      refused: null,
      ring: false,
      hadRing: false
    };
    await this.ports.mapChange(map => {
      const current = findAnnotatedImage(map.canvasItems ?? [], action.imageId);
      if (!current) {
        box.refused = "ui.map_chat_skip_image_gone";
        return;
      }
      // A top-level topic this reply made joins the picture's ring; one that already existed, or hangs under a parent, does not.
      const topic = map.nodes.find(node => node.id === nodeId);
      const ring =
        !!topic &&
        !topic.parentId &&
        run.created.includes(nodeId) &&
        !ringMemberIds(map.nodes, map.canvasItems ?? []).has(nodeId);
      const marked: AnchorRelation = ring ? { ...link, ring: true } : link;
      if (!anchorRelationAllowed(current, marked)) box.refused = "ui.map_chat_skip_relation_not_allowed";
      else {
        box.hadRing = ringMembers(map.canvasItems ?? [], map.nodes).some(member => member.imageId === action.imageId);
        map.canvasItems = addAnchorRelation(map.canvasItems ?? [], action.imageId, marked);
        box.ring = ring;
      }
    }, false);
    if (box.refused) return skipped(box.refused);
    if (box.ring) {
      (run.ringImages ??= new Set()).add(action.imageId);
      const added = ((run.ringAdded ??= new Map()).get(action.imageId) ?? {
        hadRing: box.hadRing,
        topicIds: []
      }) as { hadRing: boolean; topicIds: string[] };
      added.topicIds.push(nodeId);
      run.ringAdded.set(action.imageId, added);
    }
    return { status: "done" };
  }
  /**
   * set_image_note: the AI's draft of what the picture shows, marked as the AI's. A plain picture becomes one with a note (in the same
   * step as the rest of the reply). Checked again against the map being edited: a note the user wrote meanwhile is kept, never
   * overwritten. Never on an AIM map.
   */
  private async chatSetImageNote(action: Extract<MapChatAction, { kind: "set_image_note" }>): Promise<ChatOutcome> {
    if (!this.map || !this.ports.relationsEnabled()) return skipped("ui.map_chat_skip_unavailable");
    const userNote = (image: AnnotatedImageItem): boolean => !!image.note && !image.noteByAi;
    const image = findAnchorableImage(this.map.canvasItems ?? [], action.imageId);
    if (!image) return skipped("ui.map_chat_skip_image_gone");
    if (userNote(image)) return skipped("ui.map_chat_skip_image_note_user");
    const box: { refused: TranslationKey | null } = { refused: null };
    await this.ports.mapChange(map => {
      const current = findAnchorableImage(map.canvasItems ?? [], action.imageId);
      if (!current) box.refused = "ui.map_chat_skip_image_gone";
      else if (userNote(current)) box.refused = "ui.map_chat_skip_image_note_user";
      else map.canvasItems = setImageNote(map.canvasItems ?? [], action.imageId, inertCode(action.note), true);
    }, false);
    return box.refused ? skipped(box.refused) : { status: "done" };
  }
  /**
   * move_anchor (G06a): runs only from a confirmed plan. The same Map.md write as dragging an anchor by hand (`updateAnchor`),
   * checked again against the map being edited: a picture that was deleted or turned back into an ordinary one, or an anchor
   * that is gone, is stale and writes nothing. Never on an AIM map.
   */
  private async chatMoveAnchor(action: Extract<MapChatAction, { kind: "move_anchor" }>): Promise<ChatOutcome> {
    if (!this.map || !this.ports.relationsEnabled()) return skipped("ui.map_chat_skip_unavailable");
    const items = this.map.canvasItems ?? [];
    // A plain picture has no anchor to move.
    const image = findAnchorableImage(items, action.imageId);
    if (!image) return skipped("ui.map_chat_skip_image_gone");
    /** Why this write is stale or cannot move the anchor now; null = it can. */
    const refusal = (current: AnnotatedImageItem): TranslationKey | null => {
      // The picture file was replaced since the suggestion: the position was meant for another picture.
      if (action.imageRef !== undefined && !movedPaths.same(current.path, action.imageRef))
        return "ui.map_chat_skip_image_gone";
      const anchor = current.anchors.find(entry => entry.id === action.anchorId);
      // Only a 2D position can be moved; never answer "done" without moving.
      return anchor && isImage2dAnchor(anchor) ? null : "ui.map_chat_skip_anchor_gone";
    };
    const early = refusal(image);
    if (early) return skipped(early);
    const box: { refused: TranslationKey | null } = { refused: null };
    await this.ports.mapChange(map => {
      const current = findAnnotatedImage(map.canvasItems ?? [], action.imageId);
      box.refused = current ? refusal(current) : "ui.map_chat_skip_image_gone";
      if (!box.refused)
        map.canvasItems = updateAnchor(map.canvasItems ?? [], action.imageId, action.anchorId, {
          at: { x: action.x, y: action.y }
        });
    }, false);
    return box.refused ? skipped(box.refused) : { status: "done" };
  }
  /**
   * set_topic_kind: the same write as the Topic type menu (`changeTopicKind`, plus the strength of a hypothesis), for every
   * target in one step. Only the note's frontmatter changes: never the title, the body, the id, the parent or a relation. A card
   * of an AIM map (or an AIM card) has no type and is skipped; a card that already has the type and strength is left alone.
   */
  private async chatSetTopicKind(
    action: Extract<MapChatAction, { kind: "set_topic_kind" }>,
    real: (id: string) => string | null,
    run?: ChatRun,
    baseline?: ChatWriteBaseline,
    sourceFileRefusal?: (node: MapNode) => ChatOutcome | null
  ): Promise<ChatOutcome> {
    if (!this.map || !this.ports.relationsEnabled()) return skipped("ui.map_chat_skip_unavailable");
    const nodes = action.nodeIds
      .map(id => real(id))
      .map(id => (id ? this.map?.nodes.find(node => node.id === id) : undefined))
      .filter((node): node is MapNode => !!node);
    if (!nodes.length) return skipped("ui.map_chat_skip_topic_gone");
    const typed = nodes;
    if (typed.some(node => this.ports.isMerging(node.id))) return skipped("ui.map_chat_skip_merge_locked");
    const kind = action.topicKind;
    // The model-written brief becomes the card's prompt, so it passes the gates of the other note writes, on the note as the
    // vault has it now: not a data source, not locked, and the prompt is still the one the model
    // was shown (a card this reply made has none to compare). A refusal is for the whole action: nothing of it is written.
    const written = new Map<string, { content: string }>();
    if (action.question && kind === "conclusion") {
      for (const node of typed) {
        const sourceRefusal = sourceFileRefusal?.(node);
        if (sourceRefusal) return sourceRefusal;
        const snapshot = await this.plugin.repo.readNoteSnapshot(node.path, this.map);
        if (!this.map) return skipped("ui.map_chat_skip_unavailable");
        if (snapshot.note.aiLocked) return skipped("ui.ai_locked_notice");
        if (!run?.created.includes(node.id)) {
          const seen = baseline?.topicHashes[node.id]?.promptHash;
          if (seen === undefined) return skipped("ui.map_chat_skip_topic_not_seen");
          if (seen !== contentHash(snapshot.note.prompt)) return skipped("ui.map_chat_skip_topic_changed");
        }
        written.set(node.id, { content: snapshot.content });
      }
    }
    const transaction = this.ports.beginMapTransaction();
    let changes = 0;
    for (const node of typed) {
      const kindChanges = this.ports.topicKindOf(node.id) !== kind;
      const hypothesis = kind === "hypothesis";
      // A card that becomes a hypothesis starts undecided with strength none (nothing is written for what is not given);
      // a hypothesis is compared by the values it shows now, and the values written are the consistent ones.
      const current: { leaning: HypothesisLeaning; strength: HypothesisStrength } =
        !kindChanges && hypothesis
          ? {
              leaning: this.ports.hypothesisLeaningOf(node.id) ?? "undecided",
              strength: this.ports.hypothesisStrengthOf(node.id) ?? "none"
            }
          : { leaning: "undecided", strength: "none" };
      const target = resolveHypothesisWrite(current, {
        leaning: hypothesis ? action.leaning : undefined,
        strength: hypothesis ? action.strength : undefined
      });
      const leaningWrite = hypothesis && !!action.leaning && (kindChanges || target.leaning !== current.leaning);
      const strengthWrite =
        hypothesis && !!action.strength && (kindChanges || leaningWrite || target.strength !== current.strength);
      // A final question's new brief is written even when the type is already conclusion.
      const briefWrite = written.has(node.id);
      if (!kindChanges && !leaningWrite && !strengthWrite && !briefWrite) continue;
      changes++;
      run?.notes?.add(node.id);
      transaction.rewriteNote(node.path, async (path, _attachment, scoped) => {
        // First, so a refused brief leaves the card as it was.
        if (briefWrite) {
          const guarded = await scoped.updateNoteGuarded(
            path,
            { prompt: asText(action.question ?? "", baseline?.givenMedia ?? new Set<string>()) },
            { expectedContent: written.get(node.id)!.content, rejectAiCard: true }
          );
          if (guarded !== "written") throw new BriefDiscarded();
        }
        if (kindChanges) await scoped.writeTopicKind(path, kind);
        if (leaningWrite) await scoped.writeHypothesisLeaning(path, target.leaning);
        if (strengthWrite) await scoped.writeHypothesisStrength(path, target.strength);
      });
    }
    if (!changes) return { status: "done" };
    const viewport = clone(this.map.viewport);
    let entry: TransactionEntry;
    try {
      entry = await transaction
        .editMap(this.path, map => {
          map.viewport = clone(viewport);
        })
        .commit({ deferRebuild: true, label: t("ui.topic_type") });
    } catch (error) {
      if (error instanceof BriefDiscarded || (error as { cause?: unknown } | null)?.cause instanceof BriefDiscarded)
        return skipped("ui.map_chat_skip_stale");
      throw error;
    }
    // Inside a reply this joins the reply's one undo step (see applyMapChatActions).
    this.history.push(entry);
    if (written.size && baseline) {
      for (const node of typed) {
        if (!written.has(node.id)) continue;
        const saved = await this.plugin.repo.readNote(node.path, this.map ?? undefined);
        this.notes.set(node.id, saved);
        const seen = baseline.topicHashes[node.id];
        if (seen) baseline.topicHashes[node.id] = { ...seen, promptHash: contentHash(saved.prompt) };
      }
    }
    return { status: "done" };
  }
  /**
   * The AI lock of a map chat write, read from disk at apply time (so a lock set after the reply was proposed still
   * counts): what the tool would change, add under, move or remove. Null when the write may go ahead.
   */
  private async chatLockSkip(
    action: Exclude<
      MapChatAction,
      {
        kind:
          | "select_topics"
          | "run_map_action"
          | "create_map"
          | "rename_map"
          | "open_map"
          | "ask_topic_kind"
          | "read_md_file";
      }
    >,
    real: (id: string) => string | null
  ): Promise<ChatOutcome | null> {
    const refused: ChatOutcome = skipped("ui.ai_locked_notice");
    const check = async (op: AiLockOp, ids: (string | null)[], to?: string | null): Promise<ChatOutcome | null> => {
      const known = ids.filter((id): id is string => !!id);
      if (!known.length) return null;
      const options = to === undefined ? undefined : { to };
      // The parents, the subtree and the related cards can count too: the rule itself says which cards it looks at.
      const involved = new Set<string>();
      aiLockBlock(op, known, this.map, id => !involved.add(id), options);
      const fresh = await this.ports.freshNotesOf([...involved]);
      return this.ports.aiLockReason(op, known, fresh, options) ? refused : null;
    };
    switch (action.kind) {
      case "add_child":
        return action.parentId ? check("addChild", [real(action.parentId)]) : null;
      case "set_topic_kind":
      case "set_appearance":
        return check(
          "write",
          action.nodeIds.map(id => real(id))
        );
      case "rename_topic":
      case "update_summary":
      case "edit_topic_note":
        return check("write", [action.nodeId]);
      case "collapse_topic":
      case "expand_topic":
        return check("write", [real(action.nodeId)]);
      case "move_topic":
        return check("move", [action.nodeId], real(action.newParentId));
      case "reorder_topics":
        return check(
          "move",
          action.nodeIds.map(id => real(id)),
          real(action.parentId)
        );
      // A relation writes both end notes' lines and Map.md: a locked end refuses it (the end cards can be ones of this reply).
      case "add_relation":
      case "remove_relation":
        return check("write", [real(action.fromId), real(action.toId)]);
      // An anchor relation is written to the card's note like a topic relation; its anchor end is no card.
      case "link_anchor":
        return check("write", [real(action.nodeId)]);
      case "delete_topic":
        return check("remove", [action.nodeId]);
      case "edit_md_file": {
        const key = normalizeVaultPath(action.path);
        if (!key) return null;
        const node = this.map?.nodes.find(item => movedPaths.same(item.path, key));
        if (node) return check("write", [node.id]);
        // A note that is not a card of this map: its own frontmatter decides.
        const file = this.ports.fileOf(key);
        const frontmatter = file ? this.app.metadataCache.getFileCache(file)?.frontmatter : undefined;
        return frontmatter && readAiLocked(frontmatter) ? refused : null;
      }
      default:
        return null;
    }
  }
  /** What the result line says of the user's own sentences: which went as asked, how many stayed, and the way to let those go too. */
  private keptOutcome(node: MapNode, kept: KeptOfUser | undefined): Pick<ChatDone, "note" | "kept" | "loud"> {
    const now = this.notes.get(node.id);
    if (!kept || !now) return {};
    const gone = kept.gone.length ? t("ui.map_chat_yours_changed_0", kept.gone.map(quoted).join("")) : "";
    if (!kept.kept.length) return gone ? { note: gone } : {};
    return {
      note: gone + t("ui.map_chat_yours_kept_0", kept.kept.length),
      ...(kept.offer
        ? { loud: true, kept: { nodeId: node.id, patch: { detail: kept.without }, seen: keptKey(now) } }
        : {})
    };
  }
  /** Whether the card is still as the answer left it, so that the user's sentences may still be let go. */
  keptStands(kept: ChatKept): boolean {
    const now = this.notes.get(kept.nodeId);
    return !!now && !now.aiLocked && !this.ports.onTab(kept.nodeId) && keptKey(now) === kept.seen;
  }
  /** 「照改」: the answer's text without the user's sentences that had stayed; one undo step of its own. */
  async letGo(kept: ChatKept): Promise<boolean> {
    const node = this.map?.nodes.find(item => item.id === kept.nodeId);
    if (!node || !(await this.chatTopicNow(node.id)) || !this.keptStands(kept)) return false;
    return (await this.ports.noteChange(node, { ...kept.patch, aiDetail: "rewrite", letGo: true })) === "written";
  }
  /** The card as the vault has it right now (the view's cache can be a debounce behind a user's edit); the cache is refreshed too. */
  private async chatTopicNow(
    id: string
  ): Promise<{ title: string; summary: string; detail: string; parentId: string | null } | null> {
    const node = this.map?.nodes.find(item => item.id === id);
    if (!node) return null;
    let fresh: Note | undefined;
    try {
      fresh = await this.plugin.repo.readNote(node.path, this.map ?? undefined);
    } catch {
      return null;
    }
    this.notes.set(id, fresh);
    return this.ports.topicState(id, fresh);
  }
  /**
   * The reason to skip a card action, or null when the card is as the model saw it. Title, parent and summary are compared
   * for every card; the Detail text only when the card was sent in full. `edit_topic_note` replaces the whole body, so it
   * needs a Detail baseline: a card the model saw only in the outline is never overwritten.
   */
  private async chatTopicStale(
    id: string,
    topicHashes: Readonly<Record<string, MapChatTopicHash>>,
    needsDetail = false
  ): Promise<ChatOutcome | null> {
    const seen = Object.prototype.hasOwnProperty.call(topicHashes, id) ? topicHashes[id] : undefined;
    const now = await this.chatTopicNow(id);
    if (!seen || !now) return skipped("ui.map_chat_skip_topic_changed");
    if (needsDetail && seen.detailHash === undefined) return skipped("ui.map_chat_skip_topic_not_seen");
    if (
      seen.title !== now.title ||
      seen.parentId !== now.parentId ||
      (seen.summary !== undefined && seen.summary !== now.summary) ||
      (seen.detailHash !== undefined && seen.detailHash !== contentHash(now.detail))
    )
      return skipped("ui.map_chat_skip_topic_changed");
    return null;
  }
  /** After this reply's own write to a card, its baseline follows, so a second action in the same reply is not mistaken for a user edit. */
  private async chatTopicAccept(id: string, topicHashes: Record<string, MapChatTopicHash>): Promise<void> {
    const seen = topicHashes[id];
    const now = await this.chatTopicNow(id);
    if (!seen || !now) return;
    topicHashes[id] = {
      title: now.title,
      parentId: now.parentId,
      ...(seen.summary !== undefined ? { summary: now.summary } : {}),
      ...(seen.summaryUnseen ? { summaryUnseen: true as const } : {}),
      ...(seen.pointsUnseen ? { pointsUnseen: true as const } : {}),
      ...(seen.detailHash !== undefined ? { detailHash: contentHash(now.detail) } : {})
    };
  }
  /** Writes `text` to the file, through its open editor when there is one, so the editor and the file stay one. */
  private async chatWriteFile(path: string, expected: string, text: string): Promise<void> {
    const source = await this.ports.readChatFile(path);
    if (!source || source.text !== expected || !movedPaths.same(source.file.path, path))
      throw this.ports.chatUndoRefusal();
    if (source.editor) {
      // No await between the live editor comparison and replacement.
      if (cardText(this.app, path, source.editor.getValue()) !== expected) throw this.ports.chatUndoRefusal();
      source.editor.setValue(editedCard(this.app, path, text));
    } else {
      await cardVault(this.app).process(source.file, current => {
        // Vault.process may wait behind another writer. Compare the actual preimage.
        if (!movedPaths.same(source.file.path, path) || current !== expected) throw this.ports.chatUndoRefusal();
        return text;
      });
    }
  }
  /** edit_md_file as an undo entry: undo puts the old text back, redo the new one, each only over the text it expects. */
  private recordChatFileEdit(path: string, before: string, after: string, run: ChatRun): void {
    run.files?.add(path);
    this.ports.noteChatOwnFile(path, after, false);
    const swap = async (expected: string, replacement: string): Promise<void> => {
      await this.chatWriteFile(path, expected, replacement);
    };
    this.history.push({ undo: () => swap(after, before), redo: () => swap(before, after), onBookSave: "keep" });
  }
  /** create_md_file as an undo entry: undo moves the file to the trash, redo creates it again, each only when nothing changed. */
  private recordChatFileCreate(path: string, content: string, run: ChatRun): void {
    run.files?.add(path);
    this.ports.noteChatOwnFile(path, content, true);
    this.history.push({
      onBookSave: "keep",
      undo: async () => {
        const file = this.ports.fileOf(path);
        if (!file || (await this.ports.chatFileText(path)) !== content) throw this.ports.chatUndoRefusal();
        await this.app.fileManager.trashFile(file);
      },
      redo: async () => {
        if (this.app.vault.getAbstractFileByPath(path)) throw this.ports.chatUndoRefusal();
        const folders = path.split("/").slice(0, -1);
        for (let depth = 1; depth <= folders.length; depth++) {
          const folder = folders.slice(0, depth).join("/");
          if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
        }
        await this.app.vault.create(path, content);
      }
    });
  }
}
