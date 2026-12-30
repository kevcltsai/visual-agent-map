import type { Menu } from "obsidian";
import { t, type TranslationKey } from "../../i18n";
import { keepsFullResearch } from "../../core/card-depth";
import { summaryOwner } from "../../core/detail-ai-hash";
import type { MapNode } from "../../map-model";
import { MAP_KEYBOARD_SHORTCUTS } from "../../ui/modals/keyboard-shortcuts-modal";
import { type PromptNoteRef } from "./prompt-run";
import type { MapCommandAction } from "./view";

/**
 * The card actions (V3.3 P1.8): one list for the command palette, the card toolbar and its ⋯, the right-click menu, the
 * selection bar and the keys. Each action says where it is offered, whether it applies to a card at all, whether it can run
 * now (and why not), and runs through the view's own method. The palette, the card ⋯ and the right-click menu are drawn from
 * it (B05–B07); the other entries move onto it one by one (B08–B10).
 */
export type CardActionId =
  | "add-topic"
  | "add-child"
  | "edge-add-topic"
  | "add-sibling"
  | "ai"
  | "research"
  | "brief-research"
  | "rewrite-summary"
  | "style"
  | "toggle-collapse"
  | "focus-branch"
  | "leave-focus"
  | "open-note"
  | "related"
  | "refit"
  | "export-notes"
  | "split"
  | "copy-as-map"
  | "copy-as-map-bare"
  | "delete-notes"
  | "delete-notes-branch"
  | "rename"
  | "add-summary-field"
  | "card-settings"
  | "select-subtopics"
  | "summary-add"
  | "tidy-branch"
  | "note-style"
  | "add-other"
  | "knowledge-ref-copy"
  | "knowledge-ref-paste"
  | "impact"
  | "open-old-version"
  | "book"
  | "remove"
  | "reorder-sibling"
  | "zoom-fit"
  | "zoom-reset"
  | "search"
  | "shortcuts"
  | "batch-color"
  | "batch-size"
  | "merge"
  | "multi-research"
  | "multi-check"
  | "move-to"
  | "merge-plain"
  | "synthesize"
  | "synthesize-setup"
  | "copy-to"
  | "add-frame"
  | "summary-add-selected"
  | "ai-lock-selected"
  | "delete-notes-selected"
  | "remove-selected"
  | "finish-selection";
/**
 * Where an action is offered: the card toolbar or the selection bar, their ⋯ lists, the right-click menu, the command palette, a
 * key, the selected card's edge entries (V3.3 A6, card-edge-entry.ts), or the empty canvas's buttons (fillEmptyMap, V3.3 A7).
 */
export type CardSurface = "toolbar" | "more" | "context" | "command" | "key" | "edge" | "canvas";
/** What an action acts on: an ordinary card, an AI card, a topic selection, the map itself, or one canvas image (P5.3). */
export type CardScope = "card" | "multi" | "map" | "image";
/** An unavailable action's reason; `reasonArgs` fill its {0}, {1}… (the locked cards of a selection, P1.9). */
export type CardAvailability =
  { ok: true } | { ok: false; reasonKey: TranslationKey; reasonArgs?: readonly (string | number)[] };

/** The plain reasons an action cannot run now (more specific ones come from the selection, such as mergeCheck's). */
export const CARD_ACTION_REASONS = {
  readOnly: "ui.card_action_off_notes_loading",
  folderCopy: "ui.card_action_off_folder_copy",
  plainTab: "ui.card_action_off_plain_tab",
  merging: "ui.card_action_off_merging",
  aiLock: "ui.card_action_off_ai_lock",
  bookLock: "ui.card_action_off_book_lock",
  presentation: "ui.card_action_off_presentation",
  multiSelect: "ui.card_action_off_multi_select",
  deeper: "ui.card_action_off_deeper"
} as const satisfies Record<string, TranslationKey>;

/** The view methods an action runs through (VisualAgentMapView.cardActionContext supplies them). */
export interface CardActionHost {
  addTopic(): void;
  addChild(node: MapNode): void;
  /** The edge entry's add: one topic per click (addTopicFromEdge's pending flag). */
  addTopicFromEdge(node: MapNode): void;
  addSibling(node: MapNode): void;
  research(node: MapNode, opener?: HTMLElement): void;
  /** The menu of what AI can do with this card, under the toolbar's AI button (card-ai.ts). */
  openAiMenu(node: MapNode, opener?: HTMLElement): void;
  /** 淺研究 of this card: one look-up, a short note. */
  briefResearch(node: MapNode): void;
  /** 用 AI 重寫摘要: the AI writes this card's summary anew, also over the user's own (backed up, undoable). */
  rewriteSummary(node: MapNode): void;
  /** The Style popover (style-popover.ts) under the card's toolbar Style button (`opener`). */
  openStyle(node: MapNode, opener?: HTMLElement): void;
  /** 「相關卡片」 of a card that is not open for reading: the list in a small window under the button. */
  openRelated(node: MapNode, opener?: HTMLElement): void;
  /** 「AI 配合新位置改寫」: the branch's texts fitted to the card it hangs under now (branch-refit.ts). */
  refit(node: MapNode): void;
  rename(node: MapNode): void;
  openNote(node: MapNode, newTab: boolean): void;
  addSummaryField(node: MapNode): void;
  cardSettings(node: MapNode): void;
  selectSubtopics(node: MapNode): void;
  addSummary(ids: readonly string[]): void;
  /** Tidy this branch (V3.3 A10): the card's branch laid out again at once (runTidy). */
  tidyBranch(node: MapNode): void;
  noteStyle(node: MapNode): void;
  fillAddMenu(menu: Menu, node: MapNode): void;
  fillBookMenu(menu: Menu, node: MapNode): void;
  /** `byKey`: the command's and Space's route, which keeps focus on the card (collapseByKey). */
  toggleCollapse(node: MapNode, byKey: boolean): void;
  reorderSibling(node: MapNode, offset: -1 | 1): void;
  remove(node: MapNode): void;
  /** B13: shows the card's branch alone (enterBranchFocus); leaves it (exitBranchFocus). */
  enterBranchFocus(node: MapNode): void;
  exitBranchFocus(): void;
  /** 「匯出成筆記」: the card and all below it are offered as notes of their own (note-export/). */
  exportNotes(node: MapNode): void;
  /** 「拆成另一張心智圖」: the card and all below it become a map of their own (branch-split.ts). */
  splitOff(node: MapNode): void;
  /** 「複製成新的心智圖」: the card and all below it copied to a map of their own, with or without their notes (map-copy/). */
  copyAsMap(node: MapNode, withoutNotes: boolean): void;
  /** 「刪除筆記」 of these cards, or of everything below them too: titles and summaries stay (note-removal.ts). */
  deleteNotes(ids: readonly string[], branch: boolean): void;
  /** Copy as reference (copyAsKnowledgeRef) / Paste reference under the card (pasteKnowledgeRef). */
  copyKnowledgeRef(node: MapNode): void;
  pasteKnowledgeRef(node: MapNode): void;
  /** Impact analysis (F09): the card's direct and guessed impact, shown read-only in the map chat window. */
  impactAnalysis(node: MapNode): void;
  zoomFit(): void;
  zoomReset(): void;
  search(): void;
  shortcuts(): void;
  /** The selection's Color popover (batch-popover.ts) above its button (`opener`) in the selection bar. */
  openBatchColor(opener?: HTMLElement): void;
  /** The selection's Size popover (batch-popover.ts) above its button (`opener`) in the selection bar. */
  openBatchSize(opener?: HTMLElement): void;
  merge(): void;
  /** The selection joined into one card as written, without AI. */
  mergePlain(): void;
  multiResearch(): void;
  /** 核對 of the selected cards against the web, and why it cannot start now, or null. */
  multiCheck(ids: readonly string[]): void;
  multiCheckOff(): TranslationKey | null;
  chooseParent(copy: boolean): void;
  synthesize(): void;
  /** The window that sets an integration up first: its name, direction, sources and style. */
  synthesizeSetup(): void;
  addFrame(): void;
  setAiLock(nodes: readonly MapNode[], locked: boolean): void;
  removeSelected(): void;
  finishSelection(): void;
}

/** What an action reads about the moment: plain state plus a few cheap lookups (VisualAgentMapView.cardActionContext). */
export interface CardActionContext {
  /** Set by `actionsFor`: the entry asking. */
  surface?: CardSurface;
  /** The one card acted on; null for a selection or the map. */
  node: MapNode | null;
  /** The canvas image acted on (its right-click menu, openImageMenu); a card, selection or map context has none. */
  image?: { id: string; annotated: boolean } | null;
  /** The cards acted on: the card, or the selection (or the right-clicked cards). */
  ids: readonly string[];
  nodes: readonly MapNode[];
  /** `node` is folded as it is drawn: a tab folds in its own view, the stored node does not say. */
  folded: boolean;
  presentation: boolean;
  /** The notes are still being read (true), or a card acted on stands on a tab ("plain"), or the map is a view-only folder copy ("copy"): the tree is not changed from here (whenEditing, canEditSummary). */
  readOnly: boolean | "plain" | "copy";
  /** Topic selection mode. */
  multiSelect: boolean;
  bookLock: { ai: boolean; structure: boolean };
  hasViewport: boolean;
  /** The map is a managed map (isManagedMapPath): the edge entries are drawn only there. */
  managedMap: boolean;
  /** The empty canvas offers its buttons: the map has no topics and the map chat is not building, planning or asking. */
  emptyCanvas: boolean;
  /** One branch is shown alone (B13's branch focus). */
  branchFocused: boolean;
  /** This map's references may change here (canEditKnowledgeRefs) and the card is not merging; a card was copied as a reference. */
  knowledgeRefs: { editable: boolean; copied: boolean };
  /** Where the card stands in a question tree: its root, one of its other cards, or null (a knowledge tree). */
  analysisRole?(id: string): "root" | "member" | null;
  note(id: string): PromptNoteRef | undefined;
  /** The map's final question: it is worked out from the other cards, never researched itself. */
  finalQuestion?(id: string): boolean;
  /** What a research of this one card does with the text it has (CardTaskContext.textAfterResearch); undefined when it has none. */
  textAfterResearch?(id: string): "kept" | "rewritten" | undefined;
  isMerging(id: string): boolean;
  /** AI is writing the card's note now (research, its charts, a task): taking the card off the map would pull the note from under it. */
  aiWriting?(id: string): boolean;
  /** The cards' titles as one list, joined with the language's list separator. */
  titles(ids: readonly string[]): string;
  /** Add summary (an empty summary the card face does not draw). */
  summaryFieldOffered(): boolean;
  /** The card's colour and styles may change here (markersEditable: not an AIM map). */
  stylesEditable: boolean;
  /** The map is an old AIM map (map.aim): its cards keep no custom size. */
  aimMap: boolean;
  /** The card's note as it was before its text was last replaced: opens that copy; null when none was kept. Only its menus ask. */
  oldVersion?(): (() => void) | null;
  /** The card is a chapter of this map's picture book (chapterRewrite.addMenu has rows). */
  bookMenu(): boolean;
  /** There is another map to find related cards in, and the card shows no tab for it (a card open for reading has one). */
  relatedOffered?(): boolean;
  /** The card was moved under another card and its branch was not fitted to it yet. */
  refitOffered?(): boolean;
  /** The card's branch can become a map of its own: it belongs to no book. */
  splitOffered?(): boolean;
  /** Why the selection cannot be merged (mergeCheck), or null. */
  mergeBlock(): TranslationKey | null;
  multiResearchRunning(): boolean;
  host: CardActionHost;
}
/** What one click adds to the context: the button (focus returns to it), Cmd/Ctrl, the menu to fill, the Alt+arrow direction. */
export interface CardActionRunOptions {
  opener?: HTMLElement;
  newTab?: boolean;
  menu?: Menu;
  offset?: -1 | 1;
}

export interface CardAction {
  id: CardActionId;
  titleKey: TranslationKey;
  /** The entries that name the action their own way today (the toolbar's short names). */
  titles?: Partial<Record<CardSurface, TranslationKey>>;
  /** An aria-label that says more than the visible name (the edge entry's). */
  ariaLabelKey?: TranslationKey;
  /** A name that follows the card (Expand / Collapse, Edit / Make it an AI card, …). */
  titleFor?(ctx: CardActionContext): TranslationKey;
  icon: string;
  iconFor?(ctx: CardActionContext): string;
  /** The `action` of its MAP_KEYBOARD_SHORTCUTS row: the key hint is read from there. */
  shortcut?: TranslationKey;
  scope: readonly CardScope[];
  surfaces: readonly CardSurface[];
  /** Position in CARD_ACTIONS; spaced by ten so an action can go in between (B13's focus on this branch). */
  order: number;
  /** A menu separator falls between two actions of different groups. */
  group: number;
  warning?: boolean;
  /** It only looks or marks, so it runs on a tab too (there a fold is of the view only). An action without it changes the tree and is refused there. */
  onTab?: true;
  /** Whether the action belongs to this card at all (it has subtopics, it is an AI card…); one that does not is not offered. */
  applies?(ctx: CardActionContext): boolean;
  available(ctx: CardActionContext): CardAvailability;
  /** What the press does to what the card has already, on a second line of its menu row. */
  noteFor?(ctx: CardActionContext): TranslationKey | undefined;
  run(ctx: CardActionContext, options?: CardActionRunOptions): void;
}

/** What becomes of the text a card has, said before the press: written again, or kept with the new one added. */
export const TEXT_AFTER = {
  kept: "ui.card_ai_keeps",
  rewritten: "ui.card_ai_rewrites"
} as const satisfies Record<string, TranslationKey>;
const OK: CardAvailability = { ok: true };
const off = (reasonKey: TranslationKey): CardAvailability => ({ ok: false, reasonKey });
type Gate = "presentation" | "readOnly" | "multiSelect" | "bookAi" | "bookStructure";
/** The gates in the order their reason is given. */
function gate(ctx: CardActionContext, gates: readonly Gate[]): CardAvailability {
  if (gates.includes("presentation") && ctx.presentation) return off(CARD_ACTION_REASONS.presentation);
  if (gates.includes("readOnly") && ctx.readOnly)
    return off(ctx.readOnly === "copy" ? CARD_ACTION_REASONS.folderCopy : CARD_ACTION_REASONS.readOnly);
  if (gates.includes("multiSelect") && ctx.multiSelect) return off(CARD_ACTION_REASONS.multiSelect);
  if (gates.includes("bookAi") && ctx.bookLock.ai) return off(CARD_ACTION_REASONS.bookLock);
  if (gates.includes("bookStructure") && ctx.bookLock.structure) return off(CARD_ACTION_REASONS.bookLock);
  return OK;
}
/**
 * The card entries (toolbar, ⋯, right-click, keys, palette): whenEditing refuses presentation and loading; selection mode has
 * none of them. The gates that keep data safe (loading, the picture-book locks, the AI lock) hold on every entry, the palette
 * included (decision #35): the surface only decides what is shown.
 */
const CARD: readonly Gate[] = ["presentation", "readOnly", "multiSelect"];
const then = (first: CardAvailability, next: () => CardAvailability): CardAvailability => (first.ok ? next() : first);
const merging = (ctx: CardActionContext, ids: Iterable<string | null>): CardAvailability => {
  for (const id of ids) if (id && ctx.isMerging(id)) return off(CARD_ACTION_REASONS.merging);
  return OK;
};
/** A card the AI is writing (in a picked branch, folded or not) holds the removal back; the reason names the first one. */
const writing = (ctx: CardActionContext, ids: readonly string[]): CardAvailability => {
  const busy = ids.find(id => ctx.aiWriting?.(id));
  return busy ? { ok: false, reasonKey: "ui.remove_selected_ai_writing_0", reasonArgs: [ctx.titles([busy])] } : OK;
};
/** Whether the notes of these cards may lose their text now: no AI is writing one, and none is part of a merge. */
const notesFree = (ctx: CardActionContext, ids: readonly string[]): CardAvailability =>
  ids.some(id => ctx.aiWriting?.(id)) ? off("ui.split_busy") : merging(ctx, ids);
/** P1.9: a selection holding a merging card refuses its batch actions (colour, size, position, merge) as a whole, naming those cards. */
const selectionMerging = (ctx: CardActionContext): CardAvailability => {
  const busy = ctx.ids.filter(id => ctx.isMerging(id));
  return busy.length ? { ok: false, reasonKey: "ui.selection_merging_0", reasonArgs: [ctx.titles(busy)] } : OK;
};
/** The AI lock keeps the AI out, never the user: of the selection's actions only the merge by AI asks it. */
const selectionLock = (ctx: CardActionContext): CardAvailability => {
  const locked = ctx.ids.filter(id => ctx.note(id)?.aiLocked === true);
  if (!locked.length) return OK;
  // English needs its singular for one card.
  return locked.length === 1
    ? { ok: false, reasonKey: "ui.selection_locked_one_0", reasonArgs: [ctx.titles(locked)] }
    : { ok: false, reasonKey: "ui.selection_locked_0_1", reasonArgs: [locked.length, ctx.titles(locked)] };
};
/** `ai`: the merge by AI, which a locked card refuses; joining the texts as they are is the user's own edit. */
const mergeAvailable =
  (ai: boolean) =>
  (ctx: CardActionContext): CardAvailability =>
    then(gate(ctx, ["bookAi"]), () =>
      then(selectionMerging(ctx), () =>
        then(ai ? selectionLock(ctx) : OK, () => {
          const reason = ctx.mergeBlock();
          return reason ? off(reason) : OK;
        })
      )
    );
const branch = (ctx: CardActionContext, id: string): string[] => {
  const out = [id];
  for (let at = 0; at < out.length; at++)
    for (const item of ctx.nodes) if (item.parentId === out[at] && !out.includes(item.id)) out.push(item.id);
  return out;
};
const hasChildren = (ctx: CardActionContext): boolean =>
  !!ctx.node && ctx.nodes.some(item => item.parentId === ctx.node!.id);
const selectionBranches = (ctx: CardActionContext): string[] => ctx.ids.flatMap(id => branch(ctx, id));
const card = (ctx: CardActionContext): MapNode => ctx.node!;
/** The selection's topics that take an AI lock (a read note), and whether all of them have it. */
function lockState(ctx: CardActionContext): { nodes: MapNode[]; all: boolean } {
  const nodes = ctx.ids
    .map(id => ctx.nodes.find(node => node.id === id))
    .filter((node): node is MapNode => !!node && !!ctx.note(node.id));
  return { nodes, all: nodes.length > 0 && nodes.every(node => ctx.note(node.id)?.aiLocked === true) };
}

/** The card acted on stands in an analysis tree: its menu leaves out what a conclusion and its evidence never use. */
const inAnalysisTree = (ctx: CardActionContext): boolean => !!ctx.node && !!ctx.analysisRole?.(ctx.node.id);

const ACTIONS: readonly CardAction[] = [
  {
    id: "add-topic",
    titleKey: "ui.command_map_add_topic",
    icon: "plus",
    scope: ["map"],
    surfaces: ["command"],
    order: 10,
    group: 1,
    available: ctx => gate(ctx, [...CARD, "bookStructure"]),
    run: ctx => ctx.host.addTopic()
  },
  {
    id: "edge-add-topic",
    titleKey: "ui.card_edge_add",
    ariaLabelKey: "ui.card_edge_add_label",
    icon: "plus",
    scope: ["card"],
    surfaces: ["edge"],
    order: 20,
    group: 1,
    // paintCardEdgeEntries: a card with a note on a managed map; drawn while cardTextEditable and no structure lock, clicked through whenEditing.
    applies: ctx => !!ctx.node && !!ctx.note(ctx.node.id) && ctx.managedMap,
    available: ctx => gate(ctx, [...CARD, "bookStructure"]),
    run: ctx => ctx.host.addTopicFromEdge(card(ctx))
  },
  {
    id: "ai",
    titleKey: "ui.card_tool_ai",
    icon: "sparkles",
    scope: ["card"],
    surfaces: ["toolbar"],
    order: 25,
    group: 2,
    // The one place that says a card can be expanded, researched, integrated or merged. It starts nothing itself: a pick puts the
    // sentence in the chat window, so the chat stays the one place to talk to AI. On a locked card it opens too: 核對 writes nothing
    // there, and every other row says why it is off.
    applies: ctx => !!ctx.node && !!ctx.note(ctx.node.id),
    available: ctx => gate(ctx, [...CARD, "bookAi"]),
    run: (ctx, options) => ctx.host.openAiMenu(card(ctx), options?.opener)
  },
  {
    id: "research",
    titleKey: "ui.card_ask_ai",
    icon: "sparkles",
    scope: ["card"],
    // Only the palette command (and the hotkey bound to it): it opens the chat window, which has the selected card as its
    // reference. The toolbar's AI button lists what AI can do with the card.
    surfaces: ["command"],
    order: 30,
    group: 2,
    // Asking about an AI-locked card is refused with a notice; the palette says so up front.
    available: ctx =>
      then(gate(ctx, [...CARD, "bookAi"]), () =>
        ctx.note(card(ctx).id)?.aiLocked ? off(CARD_ACTION_REASONS.aiLock) : OK
      ),
    run: (ctx, options) => ctx.host.research(card(ctx), options?.opener)
  },
  {
    id: "style",
    titleKey: "ui.card_menu_style",
    titles: { toolbar: "ui.topic_style" },
    icon: "paintbrush",
    scope: ["card"],
    surfaces: ["toolbar", "context"],
    order: 35,
    group: 2,
    // B08: the toolbar's Style (an AI card has it in its ⋯); each choice in the popover goes through whenEditing and
    // mergeUnlocked. A colour or style is neither card AI nor structure (decision #62), so the picture-book locks keep it.
    applies: ctx => !!ctx.node && !!ctx.note(ctx.node.id) && ctx.stylesEditable,
    available: ctx => gate(ctx, CARD),
    run: (ctx, options) => ctx.host.openStyle(card(ctx), options?.opener)
  },
  {
    id: "open-note",
    onTab: true,
    titleKey: "ui.card_menu_open_note",
    titles: { toolbar: "ui.card_tool_note" },
    icon: "file-text",
    scope: ["card"],
    surfaces: ["toolbar", "context", "command"],
    order: 40,
    group: 2,
    // The command opens the details whenever a card is selected, presenting or picking topics included. The toolbar's Note
    // only reads, so it works while loading and presenting (V3.3 A5); the toolbar is not drawn while picking topics.
    // B05: while the notes load the toolbar hides every other button; ⋯ still opens, its rows greyed with the reason.
    available: ctx =>
      ctx.surface === "command" ? OK : ctx.surface === "toolbar" ? gate(ctx, ["multiSelect"]) : gate(ctx, CARD),
    run: (ctx, options) => ctx.host.openNote(card(ctx), options?.newTab ?? false)
  },
  {
    // It reads the other maps and changes nothing here, so a tab, a lock or loading does not hold it back.
    id: "related",
    onTab: true,
    titleKey: "ui.related_cards",
    icon: "waypoints",
    scope: ["card"],
    surfaces: ["toolbar"],
    order: 42,
    group: 2,
    applies: ctx => !!ctx.node && !!ctx.note(ctx.node.id) && !!ctx.relatedOffered?.(),
    available: ctx => gate(ctx, ["presentation", "multiSelect"]),
    run: (ctx, options) => ctx.host.openRelated(card(ctx), options?.opener)
  },
  {
    id: "rewrite-summary",
    titleKey: "ui.card_menu_rewrite_summary",
    icon: "pen-line",
    scope: ["card"],
    surfaces: ["context"],
    order: 45,
    group: 3,
    // The research levels in the order of the arrow beside 全部研究: 詳細摘要 (this one, for one card), then 快速研究.
    // Offered for a summary that is not known to be the AI's (the levels keep it), and for an emptied one of a researched card.
    applies: ctx => {
      const note = ctx.node && ctx.note(ctx.node.id);
      const owner = note ? summaryOwner(note) : "ai";
      return owner === "none" ? note?.status === "completed" : owner !== "ai";
    },
    available: ctx =>
      then(gate(ctx, [...CARD, "bookAi"]), () =>
        ctx.note(card(ctx).id)?.aiLocked ? off(CARD_ACTION_REASONS.aiLock) : OK
      ),
    run: ctx => ctx.host.rewriteSummary(card(ctx))
  },
  {
    id: "brief-research",
    titleKey: "ui.card_menu_brief_research",
    icon: "scan-text",
    scope: ["card"],
    surfaces: ["context"],
    order: 46,
    group: 3,
    // A card with a deep research keeps it: the short note never replaces a deeper one.
    available: ctx =>
      then(gate(ctx, [...CARD, "bookAi"]), () => {
        const note = ctx.note(card(ctx).id);
        if (note?.aiLocked) return off(CARD_ACTION_REASONS.aiLock);
        if (ctx.finalQuestion?.(card(ctx).id)) return off("ui.topic_chat_final_question_no_research");
        return keepsFullResearch(note) ? off(CARD_ACTION_REASONS.deeper) : OK;
      }),
    noteFor: ctx => {
      const after = ctx.textAfterResearch?.(card(ctx).id);
      return after && TEXT_AFTER[after];
    },
    run: ctx => ctx.host.briefResearch(card(ctx))
  },
  {
    // Moving changes no text. The toolbar offers this only after a move; the right-click menu has it for every card under another one.
    id: "refit",
    titleKey: "ui.refit_action",
    titles: { toolbar: "ui.refit_action_moved" },
    icon: "git-pull-request-arrow",
    scope: ["card"],
    surfaces: ["toolbar", "context"],
    order: 47,
    group: 3,
    applies: ctx =>
      !!ctx.node?.parentId &&
      !!ctx.note(ctx.node.id) &&
      !ctx.aimMap &&
      (ctx.surface !== "toolbar" || !!ctx.refitOffered?.()),
    available: ctx =>
      then(gate(ctx, [...CARD, "bookAi"]), () =>
        ctx.note(card(ctx).id)?.aiLocked ? off(CARD_ACTION_REASONS.aiLock) : merging(ctx, branch(ctx, card(ctx).id))
      ),
    run: ctx => ctx.host.refit(card(ctx))
  },
  {
    id: "rename",
    titleKey: "ui.shortcut_rename",
    icon: "pencil",
    shortcut: "ui.shortcut_rename",
    scope: ["card"],
    surfaces: ["command", "key"],
    order: 50,
    group: 2,
    applies: ctx => !!ctx.node && !!ctx.note(ctx.node.id),
    available: ctx => gate(ctx, CARD),
    run: ctx => ctx.host.rename(card(ctx))
  },
  {
    id: "card-settings",
    titleKey: "ui.card_settings_menu",
    icon: "settings-2",
    scope: ["card"],
    surfaces: ["more", "context"],
    order: 60,
    group: 3,
    available: ctx => gate(ctx, [...CARD, "bookStructure"]),
    run: ctx => ctx.host.cardSettings(card(ctx))
  },
  {
    id: "focus-branch",
    onTab: true,
    titleKey: "ui.focus_branch",
    icon: "focus",
    scope: ["card"],
    surfaces: ["more", "context", "command"],
    order: 65,
    group: 3,
    // A card with subtopics; while one branch is focused the map's "Leave focus" is offered instead. enterBranchFocus refuses
    // while presenting; selection mode has no card entries.
    applies: ctx => hasChildren(ctx) && !ctx.branchFocused,
    available: ctx => gate(ctx, CARD),
    run: ctx => ctx.host.enterBranchFocus(card(ctx))
  },
  {
    id: "leave-focus",
    onTab: true,
    titleKey: "ui.exit_branch_focus",
    icon: "minimize-2",
    scope: ["map"],
    surfaces: ["command"],
    order: 66,
    group: 3,
    applies: ctx => ctx.branchFocused,
    available: () => OK,
    run: ctx => ctx.host.exitBranchFocus()
  },
  {
    id: "add-summary-field",
    titleKey: "ui.card_tool_add_summary",
    icon: "text",
    scope: ["card"],
    // B08: out of the toolbar, into the ⋯ and the right-click menu (mockup §4).
    surfaces: ["more", "context"],
    order: 70,
    group: 3,
    applies: ctx => ctx.summaryFieldOffered(),
    available: ctx => gate(ctx, CARD),
    run: ctx => ctx.host.addSummaryField(card(ctx))
  },
  {
    id: "select-subtopics",
    onTab: true,
    titleKey: "ui.select_subtopics",
    icon: "list-checks",
    scope: ["card"],
    surfaces: ["more"],
    order: 80,
    group: 3,
    applies: ctx => hasChildren(ctx) && !ctx.folded,
    available: ctx => gate(ctx, [...CARD, "bookStructure"]),
    run: ctx => ctx.host.selectSubtopics(card(ctx))
  },
  {
    id: "summary-add",
    titleKey: "ui.summary_add",
    icon: "brackets",
    scope: ["card"],
    surfaces: ["more"],
    order: 90,
    group: 3,
    applies: ctx => !inAnalysisTree(ctx),
    available: ctx => gate(ctx, CARD),
    run: ctx => ctx.host.addSummary([card(ctx).id])
  },
  {
    id: "tidy-branch",
    titleKey: "ui.tidy_branch",
    icon: "workflow",
    scope: ["card"],
    surfaces: ["more"],
    order: 95,
    group: 3,
    applies: hasChildren,
    available: ctx => gate(ctx, CARD),
    run: ctx => ctx.host.tidyBranch(card(ctx))
  },
  {
    id: "note-style",
    titleKey: "ui.note_style_menu",
    icon: "palette",
    scope: ["card", "multi"],
    surfaces: ["more", "context"],
    order: 100,
    group: 3,
    // A card has it in its ⋯ and right-click; a selection only in the right-click menu, and only for one topic.
    applies: ctx => !inAnalysisTree(ctx) && (!!ctx.node || (ctx.surface === "context" && ctx.ids.length === 1)),
    available: ctx => gate(ctx, ctx.node ? CARD : ["presentation", "readOnly"]),
    run: ctx => {
      const node = ctx.node ?? ctx.nodes.find(item => item.id === ctx.ids[0]);
      if (node) ctx.host.noteStyle(node);
    }
  },
  {
    id: "book",
    titleKey: "ui.book_card_menu",
    icon: "book-open",
    scope: ["card"],
    surfaces: ["context"],
    order: 130,
    group: 3,
    applies: ctx => ctx.bookMenu(),
    available: ctx => gate(ctx, CARD),
    run: (ctx, options) => {
      if (options?.menu) ctx.host.fillBookMenu(options.menu, card(ctx));
    }
  },
  {
    id: "add-child",
    titleKey: "ui.card_menu_add_child",
    icon: "plus",
    shortcut: "ui.shortcut_add_subtopic",
    scope: ["card"],
    // B08: off the toolbar (the edge "+ Topic card" and Tab replace it); kept in the ⋯ and the right-click menu.
    surfaces: ["more", "context", "command", "key"],
    order: 140,
    group: 4,
    available: ctx => gate(ctx, [...CARD, "bookStructure"]),
    run: ctx => ctx.host.addChild(card(ctx))
  },
  {
    id: "add-sibling",
    titleKey: "ui.card_menu_add_sibling",
    icon: "list-plus",
    shortcut: "ui.shortcut_add_sibling",
    scope: ["card"],
    surfaces: ["context", "command", "key"],
    order: 150,
    group: 4,
    // A tree of evidence has one conclusion: its root offers no sibling.
    applies: ctx => !(ctx.node && ctx.analysisRole?.(ctx.node.id) === "root"),
    available: ctx => gate(ctx, [...CARD, "bookStructure"]),
    run: ctx => ctx.host.addSibling(card(ctx))
  },
  {
    id: "add-other",
    titleKey: "ui.card_tool_add_other",
    icon: "plus",
    scope: ["card"],
    surfaces: ["more"],
    order: 160,
    group: 4,
    applies: ctx => !inAnalysisTree(ctx),
    available: ctx => gate(ctx, [...CARD, "bookStructure"]),
    run: (ctx, options) => {
      if (options?.menu) ctx.host.fillAddMenu(options.menu, card(ctx));
    }
  },
  {
    id: "export-notes",
    titleKey: "ui.note_export_action",
    icon: "file-output",
    scope: ["card"],
    surfaces: ["context"],
    order: 161,
    group: 4,
    applies: ctx => !ctx.aimMap,
    available: ctx => gate(ctx, CARD),
    run: ctx => ctx.host.exportNotes(card(ctx))
  },
  {
    id: "split",
    titleKey: "ui.split_action",
    icon: "split",
    scope: ["card"],
    surfaces: ["context"],
    order: 162,
    group: 4,
    // An old AIM map, a question tree and a book are read as one: nothing is taken out of them.
    applies: ctx =>
      !!ctx.node?.parentId && hasChildren(ctx) && !ctx.aimMap && !inAnalysisTree(ctx) && !!ctx.splitOffered?.(),
    available: ctx =>
      then(gate(ctx, [...CARD, "bookStructure"]), () => {
        const ids = branch(ctx, card(ctx).id);
        const busy = ids.some(id => ctx.aiWriting?.(id));
        return busy ? off("ui.split_busy") : merging(ctx, ids);
      }),
    run: ctx => ctx.host.splitOff(card(ctx))
  },
  {
    // It only reads this map, so nothing here holds it back but a note that is not read yet.
    id: "copy-as-map",
    onTab: true,
    titleKey: "ui.copy_as_map",
    icon: "copy",
    scope: ["card"],
    surfaces: ["context"],
    order: 162.2,
    group: 4,
    applies: ctx => hasChildren(ctx) && !ctx.aimMap,
    available: ctx => gate(ctx, CARD),
    run: ctx => ctx.host.copyAsMap(card(ctx), false)
  },
  {
    id: "copy-as-map-bare",
    onTab: true,
    titleKey: "ui.copy_as_map_bare",
    icon: "copy-minus",
    scope: ["card"],
    surfaces: ["context"],
    order: 162.4,
    group: 4,
    applies: ctx => hasChildren(ctx) && !ctx.aimMap,
    available: ctx => gate(ctx, CARD),
    run: ctx => ctx.host.copyAsMap(card(ctx), true)
  },
  {
    id: "knowledge-ref-copy",
    onTab: true,
    titleKey: "ui.knowledge_ref_copy",
    icon: "link",
    scope: ["card"],
    surfaces: ["context"],
    order: 163,
    group: 4,
    // Only where the map's references may change (not AIM, not picking, not loading) and not on a merging card.
    applies: ctx => ctx.knowledgeRefs.editable,
    available: ctx => gate(ctx, CARD),
    run: ctx => ctx.host.copyKnowledgeRef(card(ctx))
  },
  {
    id: "knowledge-ref-paste",
    titleKey: "ui.knowledge_ref_paste",
    icon: "clipboard-paste",
    scope: ["card"],
    surfaces: ["context"],
    order: 166,
    group: 4,
    applies: ctx => ctx.knowledgeRefs.editable && ctx.knowledgeRefs.copied,
    available: ctx => gate(ctx, CARD),
    run: ctx => ctx.host.pasteKnowledgeRef(card(ctx))
  },
  {
    id: "impact",
    onTab: true,
    titleKey: "ui.card_menu_impact",
    icon: "git-fork",
    scope: ["card"],
    surfaces: ["context"],
    order: 168,
    group: 4,
    // Read only (it writes nothing): it works while merging or on an AIM map, but like every row it is greyed while the notes load (decision #35).
    available: ctx => gate(ctx, ["readOnly"]),
    run: ctx => ctx.host.impactAnalysis(card(ctx))
  },
  {
    // The way back to a replaced text once 「N 張換了新內容」 was put away. It opens a copy and changes nothing.
    id: "open-old-version",
    onTab: true,
    titleKey: "ui.run_left_backup",
    icon: "history",
    scope: ["card"],
    surfaces: ["more", "context"],
    order: 169,
    group: 4,
    applies: ctx => !!ctx.oldVersion?.(),
    available: ctx => gate(ctx, CARD),
    run: ctx => ctx.oldVersion?.()?.()
  },
  {
    id: "toggle-collapse",
    onTab: true,
    titleKey: "ui.card_menu_collapse",
    titleFor: ctx => (ctx.folded ? "ui.card_menu_expand" : "ui.card_menu_collapse"),
    icon: "chevrons-down-up",
    iconFor: ctx => (ctx.folded ? "chevrons-up-down" : "chevrons-down-up"),
    shortcut: "ui.shortcut_toggle_collapse",
    scope: ["card"],
    surfaces: ["context", "command", "key"],
    order: 170,
    group: 5,
    applies: hasChildren,
    available: ctx => gate(ctx, CARD),
    run: ctx => ctx.host.toggleCollapse(card(ctx), ctx.surface !== "context")
  },
  {
    id: "delete-notes",
    titleKey: "ui.notes_delete",
    icon: "file-x",
    scope: ["card"],
    surfaces: ["context"],
    order: 172,
    group: 5,
    warning: true,
    applies: ctx => !!ctx.node && !!ctx.note(ctx.node.id) && !ctx.aimMap,
    available: ctx => then(gate(ctx, [...CARD, "bookAi"]), () => notesFree(ctx, [card(ctx).id])),
    run: ctx => ctx.host.deleteNotes([card(ctx).id], false)
  },
  {
    id: "delete-notes-branch",
    titleKey: "ui.notes_delete_branch",
    icon: "folder-x",
    scope: ["card"],
    surfaces: ["context"],
    order: 174,
    group: 5,
    warning: true,
    applies: ctx => hasChildren(ctx) && !ctx.aimMap,
    available: ctx => then(gate(ctx, [...CARD, "bookAi"]), () => notesFree(ctx, branch(ctx, card(ctx).id))),
    run: ctx => ctx.host.deleteNotes([card(ctx).id], true)
  },
  {
    id: "remove",
    titleKey: "ui.remove_from_map",
    icon: "trash-2",
    shortcut: "ui.shortcut_remove",
    scope: ["card"],
    surfaces: ["context", "key"],
    order: 180,
    group: 5,
    warning: true,
    // removeByKey: a leaf refuses itself merging, a card with subtopics its whole branch (confirmRemoveNode).
    available: ctx =>
      then(gate(ctx, [...CARD, "bookStructure"]), () => {
        const ids = hasChildren(ctx) ? branch(ctx, card(ctx).id) : [card(ctx).id];
        return then(merging(ctx, ids), () => writing(ctx, ids));
      }),
    run: ctx => ctx.host.remove(card(ctx))
  },
  {
    id: "reorder-sibling",
    titleKey: "ui.shortcut_reorder_sibling",
    icon: "arrow-up-down",
    shortcut: "ui.shortcut_reorder_sibling",
    scope: ["card"],
    surfaces: ["key"],
    order: 190,
    group: 5,
    applies: ctx => !!ctx.node?.parentId,
    available: ctx => then(gate(ctx, CARD), () => merging(ctx, [card(ctx).id, card(ctx).parentId])),
    run: (ctx, options) => ctx.host.reorderSibling(card(ctx), options?.offset ?? 1)
  },
  {
    id: "zoom-fit",
    onTab: true,
    titleKey: "ui.command_map_zoom_fit",
    icon: "maximize",
    scope: ["map"],
    surfaces: ["command"],
    order: 200,
    group: 6,
    applies: ctx => ctx.hasViewport,
    available: () => OK,
    run: ctx => ctx.host.zoomFit()
  },
  {
    id: "zoom-reset",
    onTab: true,
    titleKey: "ui.command_map_zoom_reset",
    icon: "scan",
    scope: ["map"],
    surfaces: ["command"],
    order: 210,
    group: 6,
    applies: ctx => ctx.hasViewport,
    available: () => OK,
    run: ctx => ctx.host.zoomReset()
  },
  {
    id: "search",
    onTab: true,
    titleKey: "ui.command_map_search",
    icon: "search",
    shortcut: "ui.shortcut_search_map",
    scope: ["map"],
    surfaces: ["command", "key"],
    order: 220,
    group: 6,
    // Mod+F also refuses while the notes load (searchKey); the command only while presenting.
    available: ctx => gate(ctx, ctx.surface === "key" ? ["presentation", "readOnly"] : ["presentation"]),
    run: ctx => ctx.host.search()
  },
  {
    id: "shortcuts",
    onTab: true,
    titleKey: "ui.command_map_shortcuts",
    icon: "keyboard",
    scope: ["map"],
    surfaces: ["command"],
    order: 230,
    group: 6,
    available: () => OK,
    run: ctx => ctx.host.shortcuts()
  },
  // The topic selection (renderSelectionBar, openSelectionMoreMenu, and the right-click on a selection). The bar reads
  // neither presentation nor notesLoading; the picture-book lock takes the AI actions, and the structure ones.
  {
    id: "merge",
    titleKey: "ui.merge",
    icon: "combine",
    scope: ["multi"],
    surfaces: ["toolbar"],
    order: 290,
    group: 1,
    available: mergeAvailable(true),
    run: ctx => ctx.host.merge()
  },
  {
    id: "multi-research",
    titleKey: "ui.multi_research",
    icon: "sparkles",
    scope: ["multi"],
    surfaces: ["toolbar"],
    order: 291,
    group: 1,
    available: ctx =>
      then(gate(ctx, ["bookAi"]), () => (ctx.multiResearchRunning() ? off("ui.multi_research_already_running") : OK)),
    run: ctx => ctx.host.multiResearch()
  },
  {
    id: "multi-check",
    titleKey: "ui.note_check",
    icon: "list-checks",
    scope: ["multi"],
    surfaces: ["toolbar"],
    order: 292,
    group: 1,
    available: ctx =>
      then(gate(ctx, ["bookAi"]), () => {
        const why = ctx.host.multiCheckOff();
        return why ? off(why) : OK;
      }),
    run: ctx => ctx.host.multiCheck(ctx.ids)
  },
  {
    // P1.9 (B19b): one colour for the whole selection, one write and one undo step (changeSelectionColor rechecks these). A
    // colour changes neither parent nor order, so the picture-book locks (card AI, structure) leave it on.
    id: "batch-color",
    titleKey: "ui.batch_color",
    icon: "palette",
    scope: ["multi"],
    surfaces: ["toolbar"],
    order: 295,
    group: 2,
    available: ctx => then(gate(ctx, ["presentation", "readOnly"]), () => selectionMerging(ctx)),
    run: (ctx, options) => ctx.host.openBatchColor(options?.opener)
  },
  {
    // P1.9 (B19c): one width and/or height for the whole selection, one Map.md write and one undo step (changeSelectionSize
    // rechecks these). A size changes neither parent, order nor any other card's place, so the picture-book locks leave it on;
    // an old AIM map has no card size.
    id: "batch-size",
    titleKey: "ui.batch_size",
    icon: "scaling",
    scope: ["multi"],
    surfaces: ["toolbar"],
    order: 296,
    group: 2,
    applies: ctx => !ctx.aimMap,
    available: ctx => then(gate(ctx, ["presentation", "readOnly"]), () => selectionMerging(ctx)),
    run: (ctx, options) => ctx.host.openBatchSize(options?.opener)
  },
  {
    id: "move-to",
    titleKey: "ui.move_to",
    icon: "folder-input",
    scope: ["multi"],
    surfaces: ["toolbar"],
    order: 320,
    group: 2,
    available: ctx =>
      then(gate(ctx, ["bookStructure"]), () => then(selectionMerging(ctx), () => merging(ctx, selectionBranches(ctx)))),
    run: ctx => ctx.host.chooseParent(false)
  },
  {
    id: "synthesize",
    titleKey: "ui.synthesize",
    titleFor: ctx => (ctx.ids.length > 1 ? "ui.synthesize_0_topics" : "ui.synthesize"),
    icon: "git-merge",
    scope: ["multi"],
    surfaces: ["more"],
    order: 330,
    group: 1,
    available: ctx =>
      then(gate(ctx, ["bookAi"]), () => (ctx.ids.length < 2 ? off("ui.select_at_least_two_topics") : OK)),
    run: ctx => ctx.host.synthesize()
  },
  {
    id: "synthesize-setup",
    titleKey: "ui.synthesize_setup",
    icon: "list-checks",
    scope: ["multi"],
    surfaces: ["more"],
    order: 332,
    group: 1,
    available: ctx =>
      then(gate(ctx, ["bookAi"]), () => (ctx.ids.length < 2 ? off("ui.select_at_least_two_topics") : OK)),
    run: ctx => ctx.host.synthesizeSetup()
  },
  {
    id: "merge-plain",
    titleKey: "ui.merge_no_ai",
    icon: "combine",
    scope: ["multi"],
    surfaces: ["more"],
    order: 334,
    group: 1,
    available: mergeAvailable(false),
    run: ctx => ctx.host.mergePlain()
  },
  {
    id: "copy-to",
    titleKey: "ui.copy_to",
    icon: "copy",
    scope: ["multi"],
    surfaces: ["more"],
    order: 340,
    group: 1,
    available: ctx => then(gate(ctx, ["bookStructure"]), () => merging(ctx, selectionBranches(ctx))),
    run: ctx => ctx.host.chooseParent(true)
  },
  {
    id: "add-frame",
    titleKey: "ui.canvas_boundary_add",
    icon: "square-dashed",
    scope: ["multi"],
    surfaces: ["more"],
    order: 350,
    group: 1,
    available: () => OK,
    run: ctx => ctx.host.addFrame()
  },
  {
    id: "summary-add-selected",
    titleKey: "ui.summary_add",
    icon: "brackets",
    scope: ["multi"],
    surfaces: ["more", "context"],
    order: 360,
    group: 1,
    // The right-click menu opens only where canEditSummary holds; the selection ⋯ has no such check.
    available: ctx => (ctx.surface === "context" ? gate(ctx, ["presentation", "readOnly"]) : OK),
    run: ctx => ctx.host.addSummary(ctx.ids)
  },
  {
    id: "ai-lock-selected",
    onTab: true,
    titleKey: "ui.ai_lock_toggle",
    titleFor: ctx => (lockState(ctx).all ? "ui.ai_unlock_selected" : "ui.ai_lock_toggle"),
    icon: "lock",
    iconFor: ctx => (lockState(ctx).all ? "unlock" : "lock"),
    scope: ["multi"],
    surfaces: ["more"],
    order: 370,
    group: 1,
    // A selection with no lockable topic shows this row disabled, with the reason (B09).
    available: ctx => (lockState(ctx).nodes.length ? OK : off("ui.card_action_off_no_lockable")),
    run: ctx => {
      const { nodes, all } = lockState(ctx);
      ctx.host.setAiLock(nodes, !all);
    }
  },
  {
    id: "delete-notes-selected",
    titleKey: "ui.notes_delete",
    icon: "file-x",
    scope: ["multi"],
    surfaces: ["more"],
    order: 380,
    group: 2,
    warning: true,
    applies: ctx => !ctx.aimMap,
    available: ctx => then(gate(ctx, ["presentation", "readOnly", "bookAi"]), () => notesFree(ctx, ctx.ids)),
    run: ctx => ctx.host.deleteNotes(ctx.ids, false)
  },
  {
    id: "remove-selected",
    titleKey: "ui.delete_selected",
    icon: "trash",
    warning: true,
    scope: ["multi"],
    surfaces: ["more", "key"],
    order: 390,
    group: 2,
    available: ctx =>
      then(gate(ctx, ["bookStructure"]), () =>
        then(merging(ctx, selectionBranches(ctx)), () => writing(ctx, selectionBranches(ctx)))
      ),
    run: ctx => ctx.host.removeSelected()
  },
  {
    id: "finish-selection",
    onTab: true,
    titleKey: "ui.selection_done",
    icon: "check",
    scope: ["multi"],
    surfaces: ["toolbar"],
    order: 410,
    group: 3,
    available: () => OK,
    run: ctx => ctx.host.finishSelection()
  }
];

/** Every action, each behind the tab check: on a tab only the ones marked `onTab` can run, so an action added later is refused there by itself. */
export const CARD_ACTIONS: readonly CardAction[] = ACTIONS.map(action => ({
  ...action,
  available: ctx =>
    ctx.readOnly !== "plain"
      ? action.available(ctx)
      : action.onTab
        ? action.available({ ...ctx, readOnly: false })
        : off(CARD_ACTION_REASONS.plainTab)
}));

/** The toolbar sets, in their order (B08, mockup §4): the card toolbar "AI | Style | Note | Related cards", after a move "AI: fit to the new place", and the selection bar. ⋯ follows on a card. */
export const CARD_TOOLBAR: Readonly<Record<"card" | "multi", readonly CardActionId[]>> = {
  card: ["ai", "style", "open-note", "related", "refit"],
  multi: ["merge", "multi-research", "multi-check", "batch-color", "batch-size", "move-to", "finish-selection"]
};

/** The palette commands (main.ts registers them by these ids) and the mapCommand action each one runs today. */
export const CARD_COMMANDS: readonly { commandId: string; mapAction: MapCommandAction; action: CardActionId }[] = [
  { commandId: "map-add-topic", mapAction: "add-topic", action: "add-topic" },
  { commandId: "map-add-subtopic", mapAction: "add-subtopic", action: "add-child" },
  { commandId: "map-add-sibling", mapAction: "add-sibling", action: "add-sibling" },
  { commandId: "map-ai-explore-selected", mapAction: "ai-explore", action: "research" },
  { commandId: "map-rename-selected", mapAction: "rename", action: "rename" },
  { commandId: "map-open-selected-details", mapAction: "open-details", action: "open-note" },
  { commandId: "map-toggle-collapse-selected", mapAction: "toggle-collapse", action: "toggle-collapse" },
  { commandId: "map-focus-branch", mapAction: "focus-branch", action: "focus-branch" },
  { commandId: "map-zoom-to-fit", mapAction: "zoom-fit", action: "zoom-fit" },
  { commandId: "map-zoom-reset", mapAction: "zoom-reset", action: "zoom-reset" },
  { commandId: "map-search", mapAction: "search", action: "search" },
  { commandId: "map-keyboard-shortcuts", mapAction: "shortcuts", action: "shortcuts" }
];

/** What the context is about: one canvas image, one card, a selection, or the map. */
export function cardActionKind(ctx: CardActionContext): CardScope {
  if (ctx.image) return "image";
  if (ctx.node) return "card";
  return ctx.ids.length ? "multi" : "map";
}

/** The actions `surface` offers for `ctx`, in order, each with whether it can run now (an unavailable one keeps its reason). */
export function actionsFor(
  surface: CardSurface,
  context: CardActionContext
): { action: CardAction; availability: CardAvailability }[] {
  const ctx = { ...context, surface };
  const kind = cardActionKind(ctx);
  const toolbar = surface === "toolbar" && kind !== "map" && kind !== "image" ? CARD_TOOLBAR[kind] : null;
  // A card's ⋯ and right-click follow the rules below (B06, B07); everything else reads the action's own surfaces.
  const rule =
    kind === "card"
      ? surface === "more"
        ? ruleMoreSet()
        : surface === "context"
          ? ruleContextSet().filter((id): id is CardActionId => id !== "separator")
          : null
      : null;
  const offered = (
    rule
      ? rule.map(id => CARD_ACTIONS.find(action => action.id === id)!)
      : CARD_ACTIONS.filter(
          action =>
            action.surfaces.includes(surface) &&
            // An image's menu has its own actions only, not the map's.
            (action.scope.includes(kind) || (kind !== "image" && action.scope.includes("map"))) &&
            (!toolbar || toolbar.includes(action.id))
        )
  ).filter(action => action.applies?.(ctx) ?? true);
  if (toolbar) offered.sort((a, b) => toolbar.indexOf(a.id) - toolbar.indexOf(b.id));
  return offered.map(action => ({ action, availability: action.available(ctx) }));
}

/** One action of a card for another menu that lists it: why it cannot run now (null when it can), and the same start. */
export function cardActionOf(id: CardActionId, ctx: CardActionContext): { off: string | null; run: () => void } {
  const action = CARD_ACTIONS.find(item => item.id === id)!;
  const availability = action.available(ctx);
  return {
    off: availability.ok ? null : t(availability.reasonKey, ...(availability.reasonArgs ?? [])),
    run: () => action.run(ctx)
  };
}

export function titleKeyFor(action: CardAction, surface: CardSurface, ctx: CardActionContext): TranslationKey {
  return action.titles?.[surface] ?? action.titleFor?.({ ...ctx, surface }) ?? action.titleKey;
}

/** The palette name of an action (main.ts names the CARD_COMMANDS by it): the action list's name, as the card ⋯ and right-click show it. */
export function commandTitleKey(id: CardActionId): TranslationKey {
  return CARD_ACTIONS.find(item => item.id === id)!.titleKey;
}

/** The action's keys, from the same rows the Keyboard shortcuts dialog lists. */
export function shortcutKeysFor(action: CardAction): readonly string[] | undefined {
  return action.shortcut ? MAP_KEYBOARD_SHORTCUTS.find(row => row.action === action.shortcut)?.keys : undefined;
}

/** The card ⋯ (B06): the card's menu actions minus its toolbar set, in order. */
export function ruleMoreSet(): CardActionId[] {
  return CARD_ACTIONS.filter(
    action =>
      action.scope.includes("card") &&
      (action.surfaces.includes("more") || action.surfaces.includes("context")) &&
      !CARD_TOOLBAR.card.includes(action.id)
  ).map(action => action.id);
}

/** The rows a card's right-click shows itself, in their order; every other row of {@link ruleContextSet} is under its 「更多」. */
export const CONTEXT_FRONT: readonly CardActionId[] = [
  "open-note",
  "brief-research",
  "add-child",
  "add-sibling",
  "remove"
];

/** The same where the card has no toolbar (逐層看): what the toolbar alone has near stands here too. */
export const CONTEXT_FRONT_NO_TOOLBAR: readonly CardActionId[] = [
  "ai",
  "open-note",
  "style",
  ...CONTEXT_FRONT.slice(1)
];

/** The right-click of such a card: what {@link actionsFor} offers there, and the AI button's list, which only the toolbar has. */
export function contextWithoutToolbar(ctx: CardActionContext): ReturnType<typeof actionsFor> {
  return [...actionsFor("context", ctx), ...actionsFor("toolbar", ctx).filter(({ action }) => action.id === "ai")];
}

/** The card right-click (B07): the toolbar set (without what only the toolbar has), a separator, then the ⋯ set. */
export function ruleContextSet(): (CardActionId | "separator")[] {
  const shared = CARD_TOOLBAR.card.filter(id =>
    CARD_ACTIONS.find(action => action.id === id)!.surfaces.includes("context")
  );
  return [...shared, "separator", ...ruleMoreSet()];
}
