import { toSimplifiedFold } from "../i18n/han-fold";
import type { MapAiMode, ResearchDepth, ResearchMode } from "../ai/types";
import type { MapChatContext } from "./map-chat-context";
import { mapChatAutoMaxCalls } from "./map-chat-chain";
import { levelsFromAction, requestedLevels } from "./expand-levels";
import { costliestTrees, quickResearchCalls, researchBatchCalls, type ResearchCallBasis } from "./research-calls";
import { groupByRoot } from "./research-plan";
import { BOOK_REQUEST } from "./steps/map-chat/default-upgrades";
import { coverCount, coverSides } from "./cover-targets";
import { COVER_ASK_CARDS } from "./steps/cover-search/step";
import { MAP_CHAT_NEW_PREFIX, type MapChatAction } from "./steps/map-chat/step";
import { oneTimeMediaFrom } from "./one-time-media";
import { videoUrlsInText, youtubeVideoId } from "./video-embeds";

/**
 * Plan confirmation. Most replies are applied at once; a reply that can do a lot of damage or cost a lot is shown as a plan
 * first and nothing is touched until the user applies it. Pure: the view reads the map, this only judges the actions.
 */

/** More actions than this need a plan (so exactly this many do not). */
export const MAP_CHAT_PLAN_ACTION_LIMIT = 15;
/** This many research targets or more need a plan. */
export const MAP_CHAT_PLAN_RESEARCH_LIMIT = 10;
/** This many cards or more to grow need a plan: a level under each of them can make the map several times as large. */
export const MAP_CHAT_PLAN_EXPAND_LIMIT = 10;
/** This many covers or more to find need a plan: it says how many cards before anything starts. */
export const MAP_CHAT_PLAN_COVERS_LIMIT = 10;
/** About how many cards one level under a card adds, as measured on a large batch: only for the "about N" of a plan. */
export const MAP_CHAT_EXPAND_NEW_PER_CARD = 10;

/** A reply that adds this many cards or more is followed by one automatic layout and a move of the view to the new cards. */
export const MAP_CHAT_AUTO_LAYOUT_MIN_NEW = 5;

/** One expand card is at most this many outline calls: the outline call, and one more when the model leaves a summary out or writes a non-heading line and is asked again. */
export const MAP_CHAT_EXPAND_CALLS_PER_CARD = 2;

/**
 * `auto_round_other_actions`: a round of an automatic continuation (second round on) asked for something outside {@link CHAIN_SAFE}.
 * Its context carries web research text, which is untrusted, so deleting, rewriting, moving, writing files, opening maps and
 * the like are always shown as a plan.
 *
 * `research_text_other_actions`: the same rule for a first round or an ordinary message of a conversation that has started research
 * (decisions #14, #16): the text can reach the model by any card or earlier reply and is untrusted wherever it is read.
 *
 * `source_text_other_actions`: the same rule when the conversation read the map's data sources or found cards of other maps (this
 * turn or an earlier one): that text, its condensed form and the turns after it are untrusted input.
 *
 * `call_budget` (auto-apply only): the segment's AI calls so far plus this reply's estimate pass {@link MAP_CHAT_AUTO_MAX_CALLS}.
 * `auto_apply_confirm` (auto-apply only): an action outside the allow-list (delete, maps, a file outside the map folder)
 * that no other reason already holds back.
 *
 * `not_requested` (decision 2026-11-28-vam-v3-3#33): the user did not ask for a change (the reply's `changeRequested` is not true), yet the
 * reply would write: every write waits as a plan, auto-apply or not. Replies of only {@link READ_ONLY_KINDS} go on at once.
 *
 * `book_plan_edit`: the reply changes a book plan under review (cards, structure or thread); it writes the author's cards, so it is always a plan, auto-apply or not.
 *
 * `many_expand`: the reply grows many cards at once; the plan says about how many cards that adds, so nobody is surprised by the size of the map.
 *
 * `many_covers`: the reply looks for the covers of many cards at once, or replaces covers that are there.
 *
 * `rollup_rewrite`: the roll-up after this reply would integrate again existing cards the chain did not create (a final question's support or
 * the final card itself); they are listed on the plan, and only those the user applies may be rewritten. Also under auto-apply.
 *
 * `move_anchor_confirm`: the reply suggests moving an existing anchor; it is always a plan (never in {@link IMAGE_SAFE_KINDS}), auto-apply or not.
 *
 * `image_preview`: the reply places or links anchors and the user chose to see image changes first. `image_other_actions`: a turn
 * that sent an image also asked for something besides the image-safe actions; the picture is untrusted input, so this is
 * a plan in either mode.
 */
export type MapChatPlanReason =
  | "not_requested"
  | "many_actions"
  | "many_research"
  | "many_expand"
  | "many_covers"
  | "new_map"
  | "image_preview"
  | "image_other_actions"
  | "auto_round_other_actions"
  | "research_text_other_actions"
  | "source_text_other_actions"
  | "call_budget"
  | "auto_apply_confirm"
  | "book_plan_edit"
  | "rollup_rewrite"
  | "move_anchor_confirm";

/** "AI changes to an image: show me first" or "apply at once"; the setting `mapChatImageMode`. */
export type MapChatImageMode = "preview" | "direct";

/**
 * An action that stores a model-written final-question brief (the note's prompt). The brief is text the model may have taken from
 * untrusted input: it skips the plan only in the first round of a reply to the
 * user's own typed message, when no image, file, card text, web, other-map or AI-found text was read, and never under auto-apply.
 */
export const carriesBrief = (action: MapChatAction): boolean =>
  (action.kind === "add_child" || action.kind === "set_topic_kind") && !!action.question;

/** The longest brief a final question keeps (the same cap the parser applies to a model-written one). */
export const BRIEF_MAX_CHARS = 2_000;

/**
 * A reply that creates the final-question card (a root `conclusion` with no brief) gets the user's own typed message as its brief:
 * the first such card only. With `anyCard` (the reply answers the first message of an empty map) every such card qualifies; otherwise
 * only a card the same reply links with `derives_from` (a plain conclusion card the user asked for must not become a final question).
 * Pure; the caller says when the message may be used (see the view's `briefFallback`).
 */
export function withTypedBrief(actions: readonly MapChatAction[], typed: string, anyCard = true): MapChatAction[] {
  const brief = typed.trim().slice(0, BRIEF_MAX_CHARS);
  if (!brief) return [...actions];
  const derived = new Set<string>();
  for (const action of actions)
    if (action.kind === "add_relation" && action.relationKind === "derives_from") {
      derived.add(action.fromId);
      derived.add(action.toId);
    }
  let used = false;
  return actions.map(action => {
    if (used || action.kind !== "add_child" || action.parentId || action.topicKind !== "conclusion" || action.question)
      return action;
    if (!anyCard && !(action.ref && derived.has(`new:${action.ref}`))) return action;
    used = true;
    return { ...action, question: brief };
  });
}

/** The only actions a turn that sent an image may do without a plan (in "direct" mode). */
const IMAGE_SAFE_KINDS: ReadonlySet<MapChatAction["kind"]> = new Set<MapChatAction["kind"]>([
  "add_anchor",
  "link_anchor",
  "add_child",
  "add_relation",
  "focus_topic",
  "auto_layout",
  "collapse_topic",
  "expand_topic"
]);

/**
 * What an automatic round (second round on) may do without a plan: add cards and links, write summaries, types and looks, change the
 * selection and the view, and start research or an expand. `run_map_action` is judged by its action: only `research_standard` and
 * `expand` are safe (an integration, a merge, a rating or an image search is not).
 */
export const CHAIN_SAFE: ReadonlySet<MapChatAction["kind"]> = new Set<MapChatAction["kind"]>([
  "add_child",
  "add_relation",
  "update_summary",
  "set_topic_kind",
  "set_appearance",
  "select_topics",
  "focus_topic",
  "read_md_file",
  "collapse_topic",
  "expand_topic",
  "auto_layout"
]);
const CHAIN_SAFE_RUN: ReadonlySet<string> = new Set(["research_standard", "expand"]);
/** An action a turn that sent an image may do without a plan (in "direct" mode); a brief never is. */
const isImageSafe = (action: MapChatAction): boolean => IMAGE_SAFE_KINDS.has(action.kind) && !carriesBrief(action);
/** True when the kind of action may be part of an automatic round without a plan (its targets are judged by {@link isChainSafeFor}). */
export const isChainSafe = (action: MapChatAction): boolean =>
  action.kind === "run_map_action"
    ? CHAIN_SAFE_RUN.has(action.action)
    : carriesBrief(action)
      ? false
      : CHAIN_SAFE.has(action.kind);

/** Actions that write nothing (selection, focus, the kind question, reading a file): a reply the user did not ask to change the map may still do them at once. Collapse, expand and layout write Map.md, so they are writes. */
const READ_ONLY_KINDS: ReadonlySet<MapChatAction["kind"]> = new Set<MapChatAction["kind"]>([
  "select_topics",
  "focus_topic",
  "ask_topic_kind",
  "read_md_file"
]);

/** The cards a reply that read web research text may rewrite or research without a plan (decision #14). */
export interface MapChatTrusted {
  /** Cards this chain created (real ids). A `new:<ref>` card of the reply itself counts too. */
  createdIds?: ReadonlySet<string>;
  /** Cards this conversation researched successfully (real ids). */
  researchedIds?: ReadonlySet<string>;
}
/**
 * {@link isChainSafe}, and for the three actions that change what a card says or runs the web on it (`update_summary`,
 * `set_topic_kind`, `research_standard`) only on a card this chain made, or (not for research) one this conversation already
 * researched. Injected text could otherwise rewrite any existing card. No target (the selection) is not known here: not safe.
 */
export function isChainSafeFor(action: MapChatAction, trusted: MapChatTrusted = {}): boolean {
  if (!isChainSafe(action)) return false;
  const made = (id: string): boolean => id.startsWith(MAP_CHAT_NEW_PREFIX) || (trusted.createdIds?.has(id) ?? false);
  const every = (ids: readonly string[], ok: (id: string) => boolean): boolean => ids.length > 0 && ids.every(ok);
  switch (action.kind) {
    case "update_summary":
      return made(action.nodeId) || (trusted.researchedIds?.has(action.nodeId) ?? false);
    case "set_topic_kind":
      return every(action.nodeIds, id => made(id) || (trusted.researchedIds?.has(id) ?? false));
    case "run_map_action":
      // Research: a card researched before is not repeated without asking (Medium 4).
      return (
        action.action !== "research_standard" ||
        every(action.nodeIds, id => made(id) && !trusted.researchedIds?.has(id))
      );
    default:
      return true;
  }
}

/**
 * An empty-target `research_standard` or `expand` runs on the selection; when an earlier `select_topics` of the same reply named
 * its cards explicitly (not `all`), the selection is those cards, so its targets resolve to them. Any other empty target stays empty
 * (the selection is not known here, see {@link isChainSafeFor}).
 */
export function resolveSelectionTargets(actions: readonly MapChatAction[]): MapChatAction[] {
  let selected: string[] | null = null;
  return actions.map(action => {
    if (action.kind === "select_topics") {
      selected = !action.all && action.nodeIds.length ? [...action.nodeIds] : null;
    } else if (action.kind === "run_map_action") {
      if (action.nodeIds.length) selected = [...action.nodeIds];
      else if (selected && CHAIN_SAFE_RUN.has(action.action)) return { ...action, nodeIds: [...selected] };
    }
    return action;
  });
}

/** What one request (a message and its automatic rounds) has built so far, for {@link holdNewTreeResearch}. */
export interface ChatBuiltTree {
  root?: true;
  child?: true;
  /** It made a final-question card or changed its premises, or found a picture to study: its research is part of the answer and is never held. */
  needsResearch?: true;
}

/**
 * Building a tree never starts research by itself (owner 2026-12-16): once a request has made a new root with subtopics, the
 * research of cards that request made is taken out, and the user starts it with a button. The model cannot be trusted with this
 * ("I want to research X" names a subject as often as it asks for research). Kept: cards that were there before, and a root
 * researched alone because its subtopics can only be listed afterwards. Expects the targets of {@link resolveSelectionTargets}.
 */
export function holdNewTreeResearch(
  actions: readonly MapChatAction[],
  before: ChatBuiltTree = {},
  createdIds: ReadonlySet<string> = new Set()
): { actions: MapChatAction[]; tree: ChatBuiltTree; held: boolean } {
  const tree = { ...before };
  for (const action of actions) {
    if (action.kind === "place_image") tree.needsResearch = true;
    if (action.kind === "set_topic_kind" && action.topicKind === "conclusion") tree.needsResearch = true;
    if (action.kind !== "add_child") continue;
    if (action.topicKind === "conclusion") tree.needsResearch = true;
    if (action.parentId) tree.child = true;
    else tree.root = true;
  }
  if (!tree.root || !tree.child || tree.needsResearch) return { actions: [...actions], tree, held: false };
  let held = false;
  const out: MapChatAction[] = [];
  for (const action of actions) {
    if (action.kind !== "run_map_action" || action.action !== "research_standard") {
      out.push(action);
      continue;
    }
    const left = action.nodeIds.filter(id => !id.startsWith("new:") && !createdIds.has(id));
    // No target of its own (the whole map, or the selection of the moment): that includes the new tree.
    if (left.length && left.length === action.nodeIds.length) out.push(action);
    else {
      held = true;
      if (left.length) out.push({ ...action, nodeIds: left });
    }
  }
  return { actions: out, tree, held };
}

/**
 * Words with which a user asks for something to be looked up, or agrees to it. A miss costs one click on the offered button, so
 * "with a source" alone is not here: that asks how sure a figure is, which the model can answer without a search.
 */
const RESEARCH_REQUEST =
  /研究|調研|调研|查|搜|上網|上网|網路|网络|核對|核对|核實|核实|審核|审核|驗證|验证|最新|重試|重试|再試|再试|重跑|調べ|検索|\b(research|look(ing)? (it |this |them )?up|search|web|online|verify|fact-?check|check|audit|latest|retry|try again)\b/i;
const AGREES =
  /^(好|好的|好啊|可以|要|對|对|是|沒問題|没问题|開始|开始|繼續|继续|ok|okay|yes|sure|go( ahead)?)[\s。.!！~]*$/i;

/**
 * Map chat answers fast by default (owner 2026-12-16): research the user's own words did not ask for is taken out and offered as a
 * button, and so is research that did not finish in the round before (`unfinished`), which only the user starts again. Kept: books,
 * pictures or videos asked for, a retry on the other provider, and a final question, whose research is part of the answer.
 */
export function holdUnaskedResearch(
  actions: readonly MapChatAction[],
  userWords: string,
  partOfAnswer: boolean,
  unfinished: ReadonlySet<string> = new Set()
): { actions: MapChatAction[]; held: string[] | null } {
  const asked =
    partOfAnswer || RESEARCH_REQUEST.test(userWords) || AGREES.test(userWords.trim()) || BOOK_REQUEST.test(userWords);
  let held: string[] | null = null;
  const out: MapChatAction[] = [];
  for (const action of actions) {
    if (action.kind !== "run_map_action" || action.action !== "research_standard" || action.otherProvider) {
      out.push(action);
      continue;
    }
    const start = asked || action.images || action.videos;
    // A final question may look a failed card up again (its own rounds are limited).
    const left = start ? action.nodeIds.filter(id => partOfAnswer || !unfinished.has(id)) : [];
    if (start && left.length === action.nodeIds.length) {
      out.push(action);
      continue;
    }
    held = [...(held ?? []), ...action.nodeIds.filter(id => !left.includes(id))];
    if (left.length) out.push({ ...action, nodeIds: left });
  }
  return { actions: out, held };
}

/** Where the reply sits in an automatic continuation. Absent = an ordinary message (or the first round). */
export interface MapChatPlanChain {
  /** The round this reply belongs to, from 1; only 2 and up use the chain rules. */
  round: number;
  /** Research targets the earlier rounds of this chain already started: splitting the work over rounds does not get around `many_research`. */
  researchSoFar: number;
  /** The same for `many_expand`: cards the earlier rounds grew. The round that passes the limit asks; after that only a large one does. */
  expandSoFar?: number;
}

export interface MapChatPlan {
  /** Every condition that holds, in a fixed order. */
  reasons: MapChatPlanReason[];
  /**
   * AI calls the actions start, counted at least (B2): each research target is its main call plus the diagram call that
   * follows the write (`options.diagrams`, on by default). Each synthesize is one integration call plus the
   * same diagram call: B2 starts it without a dialog and without the directions step. An expand is {@link MAP_CHAT_EXPAND_CALLS_PER_CARD} outline calls per
   * card it is asked for (the second is the ask-again when a summary is missing; its subtopics are added without further AI calls), one for a merge, one for each card a find_images targets, two for every 20 cards a find_covers targets (at least) and four for a place_image (the search and up to three looks at a found picture; the loadable-image check is not an AI call). Writes to cards and notes, create_map, open_map and the view operations are 0.
   * The chat reply itself is not counted.
   */
  estimatedCalls: number;
  /** The reason that is there only because the reply also names the map (see {@link NAME_HELD}): the card then says so. */
  nameHeld?: MapChatPlanReason;
}

type PlanContext = Pick<MapChatContext, "parents" | "selectedCount"> &
  Partial<Pick<MapChatContext, "research" | "selectedIds">>;

/** Number of cards a research or expand action works on: its own targets, or the selection at that point of the reply. */
function targetCount(nodeIds: string[], selection: number): number {
  return nodeIds.length ? nodeIds.length : selection;
}

/**
 * Cards a reply starts research on, counted the way a plan is judged: the targets of each research action, or the selection at
 * that point of the reply (an earlier `select_topics` or run action changes it).
 */
export function researchTargetsOf(actions: readonly MapChatAction[], selectedCount: number): number {
  let research = 0;
  let selection = selectedCount;
  for (const action of actions) {
    if (action.kind === "select_topics") selection = action.nodeIds.length;
    else if (action.kind === "run_map_action") {
      if (action.nodeIds.length) selection = action.nodeIds.length;
      if (action.action === "research_standard") research += targetCount(action.nodeIds, selection);
    }
  }
  return research;
}

/**
 * What the expands of a reply grow: `cards`, counted like {@link researchTargetsOf}, and whether any is asked for more than one
 * level. "Grow each branch of X" is not counted: its button is offered for a few branch ends only.
 */
export function expandGrowthOf(
  actions: readonly MapChatAction[],
  selectedCount: number
): { cards: number; deeper: boolean } {
  let cards = 0;
  let deeper = false;
  let selection = selectedCount;
  for (const action of actions) {
    if (action.kind === "select_topics") selection = action.nodeIds.length;
    else if (action.kind === "run_map_action") {
      if (action.nodeIds.length) selection = action.nodeIds.length;
      if (action.action !== "expand" || action.each) continue;
      cards += targetCount(action.nodeIds, selection);
      const levels = levelsFromAction(action.levels) ?? requestedLevels(action.direction);
      if (levels !== undefined && levels !== 1) deeper = true;
    }
  }
  return { cards, deeper };
}

/** Calls one synthesis makes on its own: the main call, then (when diagrams are on) the diagram call, then (a style with section counts) the count repair. A researched card is counted by `researchCardCalls`. */
export const mapChatCallsPerTask = (diagrams: boolean, countRepair = false): number =>
  (diagrams ? 2 : 1) + (countRepair ? 1 : 0);

/** Pictures put into cards without asking: into the note (find_images) or as the cover (find_covers, which has a limit of its own). */
const isCardPicture = (action: MapChatAction): boolean =>
  action.kind === "run_map_action" && (action.action === "find_images" || action.action === "find_covers");

/** A place_image: the search (1) and up to 3 looks at a found picture (the suitability check). */
const PLACE_IMAGE_CALLS = 4;
/**
 * A web picture put on the canvas. Kept apart from {@link isCardPicture}: it must not inherit that action's exemptions (the search
 * words come from the model, so a turn that may read web text or sent a picture gets a plan).
 */
const isPlaceImage = (action: MapChatAction): boolean => action.kind === "place_image";

/**
 * AI calls the actions start, counted at least (see {@link MapChatPlan.estimatedCalls}). `diagrams` is the "Add diagrams after
 * research" setting (on unless false).
 */
export function estimateChatCalls(
  actions: readonly MapChatAction[],
  context: Pick<PlanContext, "selectedCount"> & Partial<Pick<PlanContext, "parents" | "selectedIds">>,
  options: ResearchCallBasis = {}
): number {
  const perTask = mapChatCallsPerTask(options.diagrams !== false, options.countRepair === true);
  // With web research off no picture is searched for.
  const web = options.web !== false;
  let calls = 0;
  let selection = context.selectedCount;
  // The cards as the map and this reply place them: a batch is planned once per tree.
  const nodes = Object.entries(context.parents ?? {}).map(([id, parentId]) => ({ id, parentId }));
  for (const action of actions)
    if (action.kind === "add_child" && action.ref)
      nodes.push({ id: `${MAP_CHAT_NEW_PREFIX}${action.ref}`, parentId: action.parentId || null });
  let selectedIds = context.selectedIds ?? [];
  for (const action of actions) {
    if (action.kind === "select_topics") {
      selection = action.nodeIds.length;
      selectedIds = action.nodeIds;
    } else if (action.kind === "place_image") calls += web ? PLACE_IMAGE_CALLS : 0;
    else if (action.kind === "run_map_action") {
      if (action.nodeIds.length) {
        selection = action.nodeIds.length;
        selectedIds = action.nodeIds;
      }
      switch (action.action) {
        case "research_standard": {
          // The worst case of a researched card; this action's own "images this time" words win over the setting.
          const cards = targetCount(action.nodeIds, selection);
          if (action.quick) {
            calls += quickResearchCalls(cards, {
              ...options,
              ...(action.images ? { quickImages: true } : action.imagesOff ? { quickImages: false } : {})
            });
            break;
          }
          const basis = {
            ...options,
            ...(action.check ? { check: true } : {}),
            ...(action.images ? { images: true } : action.imagesOff ? { images: false } : {})
          };
          const trees =
            selectedIds.length === cards && selectedIds.every(id => nodes.some(node => node.id === id))
              ? [...groupByRoot(nodes, selectedIds).values()].map(ids => ids.length)
              : costliestTrees(cards, basis);
          calls += researchBatchCalls(trees, basis);
          break;
        }
        case "expand":
          calls += targetCount(action.nodeIds, selection) * MAP_CHAT_EXPAND_CALLS_PER_CARD;
          break;
        case "merge":
          calls += 1;
          break;
        case "synthesize":
          calls += perTask;
          break;
        case "find_images":
          calls += web ? targetCount(action.nodeIds, selection) : 0;
          break;
        case "find_covers":
          // At least: phrases and a choice for each group of cards. The ones hard to find take more, until their time is up.
          calls += web ? Math.ceil(coverCount([action], selection) / COVER_ASK_CARDS) * 2 : 0;
          break;
      }
    }
  }
  return calls;
}

const AUTO_ALLOWED_KINDS: ReadonlySet<MapChatAction["kind"]> = new Set<MapChatAction["kind"]>([
  "add_child",
  "rename_topic",
  "update_summary",
  "edit_topic_note",
  "set_topic_kind",
  "move_topic",
  "reorder_topics",
  "add_relation",
  "remove_relation",
  "set_appearance",
  "select_topics",
  "focus_topic",
  "collapse_topic",
  "expand_topic",
  "auto_layout",
  "ask_topic_kind"
]);
const AUTO_ALLOWED_RUN: ReadonlySet<string> = new Set([
  "research_standard",
  "expand",
  "find_images",
  "find_covers",
  "synthesize"
]);

/** A vault path as a list of segments, or null when it is absolute, empty or climbs out with `..`. */
function pathSegments(path: string): string[] | null {
  const raw = path.replace(/\\/g, "/");
  if (raw.startsWith("/")) return null;
  const parts = raw.split("/").filter(part => part !== "" && part !== ".");
  return parts.length && !parts.includes("..") ? parts : null;
}
/** True when `path` is one of `paths` (same segments). */
function isReadablePath(path: string, paths: readonly string[] | undefined): boolean {
  const own = pathSegments(path)?.join("/");
  return !!own && !!paths?.some(item => pathSegments(item)?.join("/") === own);
}
/** True when `path` is a file inside `folder` (whole segments, so "Foo" does not hold "Foobar/x.md"; no `..` escape). */
export function isInsideMapFolder(path: string, folder: string | undefined): boolean {
  if (!folder) return false;
  const inner = pathSegments(path);
  const base = pathSegments(folder);
  if (!inner || !base || inner.length <= base.length) return false;
  return base.every((part, index) => inner[index] === part);
}

/** The reasons a map's name alone can bring up. */
const NAME_HELD: ReadonlySet<MapChatPlanReason> = new Set<MapChatPlanReason>([
  "auto_round_other_actions",
  "research_text_other_actions",
  "source_text_other_actions",
  "image_other_actions",
  "auto_apply_confirm"
]);

/** What the first reply on an empty map may do without a plan however many actions it has: it only adds, and one undo takes it all back. */
const isFirstBuildSafe = (action: MapChatAction): boolean =>
  action.kind === "rename_map" || (action.kind !== "run_map_action" && CHAIN_SAFE.has(action.kind));

/** The plan a reply needs, or null when it can be applied at once. */
export function planFor(...[given, context, options]: Parameters<typeof judgePlan>): MapChatPlan | null {
  const plan = judgePlan(given, context, options);
  const rest = given.filter(action => action.kind !== "rename_map");
  const held = rest.length < given.length ? plan?.reasons.find(reason => NAME_HELD.has(reason)) : undefined;
  if (!plan || !held || judgePlan(rest, context, options)?.reasons.includes(held)) return plan;
  return { ...plan, nameHeld: held };
}

/** The rule itself (see {@link planFor}). `diagrams` is the "Add diagrams after research" setting. */
function judgePlan(
  given: readonly MapChatAction[],
  context: PlanContext,
  options: ResearchCallBasis & {
    imageMode?: MapChatImageMode;
    imageAttached?: boolean;
    chain?: MapChatPlanChain;
    /** Cards that may be rewritten or researched without a plan when the reply read research text or is an automatic round. */
    trusted?: MapChatTrusted;
    /** This conversation has started research (decision #17): any turn of it may read web text, so the allow-list applies. */
    chatStartedResearch?: boolean;
    /** This conversation sent the map's data sources in this turn or an earlier one: the same allow-list applies. */
    chatReadSources?: boolean;
    /**
     * The request was built on an empty map, with no earlier turn, as the first round and with nothing attached or included: only
     * then may a model-written brief (a final question) apply without a plan. Missing means a plan.
     */
    briefMayApply?: boolean;
    /** The first message on an empty map, with nothing attached: more than `MAP_CHAT_PLAN_ACTION_LIMIT` actions that just add need no plan. */
    firstBuild?: boolean;
    /** How many existing cards the roll-up after this reply would integrate again without the chain having made them: any means a plan. */
    rollupRewrites?: number;
    /** "Apply this whole conversation automatically": skips the size and other-actions rules for the allow-listed actions; deleting, maps and files outside `mapFolder` still get a plan. */
    autoApply?: boolean;
    /** Folder of the current Map.md: md files inside it are allowed under `autoApply`. */
    mapFolder?: string;
    /** Attached or own files the chat may read (read_md_file only, never edits): allowed under `autoApply` even outside `mapFolder`. */
    readablePaths?: readonly string[];
    /** AI calls this segment of the chain already made (the call budget under `autoApply`). */
    callsSoFar?: number;
    /**
     * The user explicitly asked for a change (the reply's `changeRequested`, decision 2026-11-28-vam-v3-3#33). `false`: every write is a
     * plan and `autoApply` does not apply. Absent: not judged (callers that apply a model reply always pass it).
     */
    changeRequested?: boolean;
  } = {}
): MapChatPlan | null {
  // The AI's one-line draft of a picture's note only fills in an empty note or rewrites its own draft (never the user's): it never
  // makes a reply a plan by itself. When the rest of the reply is a plan, the draft waits on it with everything else.
  const actions = given.filter(action => action.kind !== "set_image_note");
  const reasons: MapChatPlanReason[] = [];
  const notRequested = options.changeRequested === false;
  // Auto-apply is only for what the user asked to change: a question does not turn into writes with the switch on.
  const auto = options.autoApply === true && !notRequested;
  if (notRequested && actions.some(action => !READ_ONLY_KINDS.has(action.kind))) reasons.push("not_requested");
  // A picture turn applied directly may place many anchors, links and topics at once (decision #14): they only add, and one undo takes them all back.
  const imageAddsOnly =
    options.imageMode === "direct" &&
    options.imageAttached === true &&
    actions.every(action => isCardPicture(action) || isImageSafe(action));
  // A reply that may read web research text (an automatic round, or any turn of a conversation that has started research:
  // the text can reach the model through any card or earlier reply, decisions #16 and #17) does not do what
  // that text could have injected: only safe actions on safe cards go without a plan. An automatic round of only such actions is
  // also not stopped by the number of actions (the first round keeps the rule).
  const autoRound = (options.chain?.round ?? 1) >= 2;
  const readsSources = options.chatReadSources === true;
  const readsResearch = autoRound || options.chatStartedResearch === true || readsSources;
  const onlySafe =
    readsResearch &&
    resolveSelectionTargets(actions).every(action => isCardPicture(action) || isChainSafeFor(action, options.trusted));
  const autoOnlySafe = autoRound && onlySafe;
  // find_images never needs a plan (owner: pictures are put in without asking) and find_covers only from its own limit on, so they do not count toward the action limit or the other-actions rules.
  // read_md_file writes nothing and is never shown (decision 2026-11-15-map-chat-file-bugs#2): it does not count either.
  const planned = actions.filter(action => !isCardPicture(action) && action.kind !== "read_md_file");
  // The first message on an empty map (`firstBuild`) has nothing there to damage: its cards are made at once.
  const firstBuild = options.firstBuild === true && !notRequested && planned.every(isFirstBuildSafe);
  if (planned.length > MAP_CHAT_PLAN_ACTION_LIMIT && !imageAddsOnly && !autoOnlySafe && !auto && !firstBuild)
    reasons.push("many_actions");
  const research = researchTargetsOf(actions, context.selectedCount);
  // The roll-up rewrites the user listed on the plan are calls too: the user consents to them.
  const calls =
    estimateChatCalls(actions, context, options) +
    (options.rollupRewrites ?? 0) * mapChatCallsPerTask(options.diagrams !== false, options.countRepair === true);
  const createsMap = actions.some(action => action.kind === "create_map");
  if (!auto && research > 0 && research + (options.chain?.researchSoFar ?? 0) >= MAP_CHAT_PLAN_RESEARCH_LIMIT)
    reasons.push("many_research");
  const grown = expandGrowthOf(actions, context.selectedCount).cards;
  const grownBefore = options.chain?.expandSoFar ?? 0;
  const passesLimit = grownBefore < MAP_CHAT_PLAN_EXPAND_LIMIT && grownBefore + grown >= MAP_CHAT_PLAN_EXPAND_LIMIT;
  if (!auto && grown > 0 && (grown >= MAP_CHAT_PLAN_EXPAND_LIMIT || passesLimit)) reasons.push("many_expand");
  // Covers the user has are never replaced unseen, not even with "apply by itself" when the reply may have read web text.
  const replacesCovers = coverSides(actions).replaced > 0;
  if (
    (!auto && coverCount(actions, context.selectedCount) >= MAP_CHAT_PLAN_COVERS_LIMIT) ||
    (replacesCovers && (!auto || readsResearch))
  )
    reasons.push("many_covers");
  if (createsMap) reasons.push("new_map");
  if (
    actions.some(
      action =>
        action.kind === "edit_book_plan" || action.kind === "edit_book_structure" || action.kind === "edit_book_thread"
    )
  )
    reasons.push("book_plan_edit");
  // Moving an anchor changes what the user placed: always a plan, whatever the image mode or auto-apply say (G06a).
  if (actions.some(action => action.kind === "move_anchor")) reasons.push("move_anchor_confirm");
  if (
    options.imageMode === "preview" &&
    actions.some(action => action.kind === "add_anchor" || action.kind === "link_anchor")
  )
    reasons.push("image_preview");
  if (
    options.imageAttached &&
    actions.some(action => !isCardPicture(action) && action.kind !== "move_anchor" && !isImageSafe(action))
  )
    reasons.push("image_other_actions");
  // Under autoApply the allow-listed actions are not held back by the other-actions rules; anything else is.
  const autoAllowed = (action: MapChatAction): boolean =>
    isCardPicture(action) ||
    (!carriesBrief(action) &&
      (action.kind === "run_map_action" ? AUTO_ALLOWED_RUN.has(action.action) : AUTO_ALLOWED_KINDS.has(action.kind))) ||
    ((action.kind === "edit_md_file" || action.kind === "create_md_file" || action.kind === "read_md_file") &&
      isInsideMapFolder(action.path, options.mapFolder)) ||
    (action.kind === "read_md_file" && isReadablePath(action.path, options.readablePaths)) ||
    (isPlaceImage(action) && !readsResearch && options.imageAttached !== true) ||
    (imageAddsOnly && isImageSafe(action));
  const allAllowed = auto && actions.every(autoAllowed);
  // Anchors the user asked to see first are held back by their own reason: "delete or rewrite" would be untrue of them.
  const onlyAnchorsHeld =
    reasons.includes("image_preview") &&
    resolveSelectionTargets(actions).every(
      action =>
        action.kind === "add_anchor" ||
        action.kind === "link_anchor" ||
        isCardPicture(action) ||
        isChainSafeFor(action, options.trusted)
    );
  if (readsResearch && !onlySafe && !onlyAnchorsHeld && !allAllowed)
    reasons.push(
      autoRound
        ? "auto_round_other_actions"
        : options.chatStartedResearch === true
          ? "research_text_other_actions"
          : "source_text_other_actions"
    );
  // A brief skips the plan only when the request itself says so (`briefMayApply`: empty map, first turn, nothing attached);
  // every other case, and a caller that does not say, confirms.
  if (options.briefMayApply !== true && actions.some(carriesBrief) && !readsResearch && !reasons.length)
    reasons.push("source_text_other_actions");
  if ((options.rollupRewrites ?? 0) > 0) reasons.push("rollup_rewrite");
  if (auto && calls + (options.callsSoFar ?? 0) > mapChatAutoMaxCalls()) reasons.push("call_budget");
  // Nothing above caught an action that auto-apply does not allow (e.g. a delete with no research read): it is still a plan.
  if (auto && !allAllowed && !reasons.length) reasons.push("auto_apply_confirm");
  return reasons.length ? { reasons, estimatedCalls: calls } : null;
}

export type MapTitleMatch<T> = { kind: "none" } | { kind: "one"; map: T } | { kind: "many"; maps: T[] };

const fold = (value: string): string =>
  toSimplifiedFold(value.normalize("NFKC")).replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The map a title names. Titles are compared after trimming, ignoring case and with Traditional and Simplified Chinese
 * folded together: an exact match wins (several exact matches stay several); with none, titles that contain the query count. The model never picks the map itself: it only names it, and this decides.
 */
export function matchMapTitle<T extends { title: string }>(query: string, maps: readonly T[]): MapTitleMatch<T> {
  const wanted = fold(query);
  if (!wanted) return { kind: "none" };
  const keyed = maps.map(map => ({ map, key: fold(map.title) })).filter(entry => entry.key);
  let hits = keyed.filter(entry => entry.key === wanted);
  if (!hits.length) hits = keyed.filter(entry => entry.key.includes(wanted));
  if (!hits.length) return { kind: "none" };
  return hits.length === 1 ? { kind: "one", map: hits[0].map } : { kind: "many", maps: hits.map(entry => entry.map) };
}

/** What tells apart the maps of a list that share a title: their folder, and a number when even the folder is the same. */
export interface MapChoicePart {
  title: string;
  folder?: string;
  seq?: number;
}
/**
 * The parts of the labels for a list of maps to pick from. A title that is alone in the list stays as it is; maps that share
 * one (compared as shown, after trimming) also get the folder their Map.md is in, and a number when the folder is shared too.
 */
export function mapChoiceParts(maps: readonly { title: string; mapPath: string }[]): MapChoicePart[] {
  const shown = (map: { title: string }): string => map.title.trim();
  const folder = (map: { mapPath: string }): string => map.mapPath.split("/").slice(0, -1).join("/");
  const same = (a: { title: string }, b: { title: string }): boolean => shown(a) === shown(b);
  const seen = new Map<string, number>();
  return maps.map(map => {
    if (maps.filter(other => same(other, map)).length < 2) return { title: map.title };
    const key = `${shown(map)}\u0000${folder(map)}`;
    const alike = maps.filter(other => same(other, map) && folder(other) === folder(map));
    if (alike.length < 2) return { title: map.title, folder: folder(map) };
    const seq = (seen.get(key) ?? 0) + 1;
    seen.set(key, seq);
    return { title: map.title, folder: folder(map), seq };
  });
}

/** What the chat hands to the multi-research for a research_standard action (the shape `startMultiResearch` takes). */
export interface ChatResearchRequest {
  /** Recorded as Standard whatever the model's `mode` says. The run itself takes web on/off from the research switches in settings (`aiModeOptions`), so with the web switch off it still runs local. */
  mapAiMode: MapAiMode;
  researchMode: ResearchMode;
  researchDepth: ResearchDepth;
  requirements: string;
  imageSearch: boolean;
  /** "This time" only, from the user's words in the chat; they win over the settings for this research and never write them. Present only when true. */
  imagesOff?: true;
  videosRequired?: true;
  videosOff?: true;
  /** The user explicitly asked for the whole note to be rewritten: this research replaces it ("fresh"). Present only when true. */
  rewrite?: true;
}
/** The research options of a research (the view hands in `aiModeOptions("research")`; core does not import an experience). */
export type ChatModeOptions = () => { researchMode: ResearchMode; researchDepth: ResearchDepth };
/**
 * A YouTube url the chat model wrote into a research direction is passed on only when the user wrote it (`userWords`: their
 * messages of this conversation): the research keeps a pasted video, so a url the chat model made up must not reach it.
 */
export function keepPastedVideoUrls(actions: readonly MapChatAction[], userWords: string): MapChatAction[] {
  const pasted = new Set(videoUrlsInText(userWords).map(url => youtubeVideoId(url)));
  return actions.map(action => {
    if (action.kind !== "run_map_action" || !action.direction) return action;
    const urls = videoUrlsInText(action.direction).filter(url => !pasted.has(youtubeVideoId(url)));
    if (!urls.length) return action;
    let direction = action.direction;
    for (const url of urls) direction = direction.split(url).join("");
    return { ...action, direction };
  });
}

/**
 * The user's own "no pictures this time" wins over the model's fields (a fast model said it would not look for pictures, sent
 * `images:false` and left `imagesOff` out, and the picture search still ran). `userWords` are the user's words of this request only
 * (the message and the follow-ups that went in), never the plugin's question text or the model's words. When they say "off", every
 * research action gets `imagesOff` and `images:false`. If the research actions of one reply differ in `imagesOff` or `images` the model has
 * followed a limit to some cards: its per-card values stay (`mixed`), and the caller keeps following the model for the rest of the
 * request (`followModel`). `find_images` is not touched.
 */
export function applyUserImagesOff(
  actions: readonly MapChatAction[],
  userWords: string,
  followModel = false
): { actions: MapChatAction[]; mixed: boolean } {
  const kept = { actions: [...actions], mixed: false };
  if (followModel || oneTimeMediaFrom(userWords).visualMode !== "off") return kept;
  const research = actions.filter(action => action.kind === "run_map_action" && action.action === "research_standard");
  const differ = (field: "images" | "imagesOff"): boolean =>
    new Set(research.map(action => action.kind === "run_map_action" && action[field] === true)).size > 1;
  if (differ("imagesOff")) return { ...kept, mixed: true };
  // Pictures asked for on some cards only: those keep them, the others are off.
  const some = differ("images");
  return {
    actions: actions.map(action =>
      action.kind === "run_map_action" && action.action === "research_standard" && !(some && action.images)
        ? { ...action, images: false, imagesOff: true as const }
        : action
    ),
    mixed: some
  };
}

/**
 * The research a reply asks for: the web mode's options (`optionsOf`), whatever `mode` or `needsWeb` the reply carries (D-2026-12-02).
 * It looks for images only when the user asked for them. `direction` is the extra requirement.
 */
export function chatResearchRequest(
  action: Extract<MapChatAction, { kind: "run_map_action" }>,
  optionsOf: ChatModeOptions
): ChatResearchRequest {
  const options = optionsOf();
  return {
    mapAiMode: "standard",
    researchMode: options.researchMode,
    researchDepth: options.researchDepth,
    requirements: action.direction,
    imageSearch: action.images === true,
    ...(action.imagesOff ? { imagesOff: true as const } : {}),
    ...(action.videos ? { videosRequired: true as const } : {}),
    ...(action.videosOff ? { videosOff: true as const } : {}),
    ...(action.check && !action.quick ? { check: true as const } : {}),
    ...(action.rewrite ? { rewrite: true as const } : {})
  };
}
