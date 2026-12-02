/** The planning chat's plan edits for a picture book on the new engine: the edit list as before/after cards, and the apply that goes through `BookRun.editPlan`. */
import { t } from "../../i18n";
import type { BookRun, BookView } from "../../core/book/book-run";
import { affectedCards, chatStructureOps, simulateStructure, type ChatStructureItem } from "../../core/book/structure";
import type { Bible, BibleEdit, StructureNode, StructureOp } from "../../core/book/types";
import type { MapChatContext, MapChatContextInput } from "../../core/map-chat-context";
import { itemText, placer, bookOutcomeText } from "./book-ui";
import type { ChatOutcome } from "./chat-action-writer";
import type { MapChatPlanDiffCard } from "./map-chat";

/** What the edits are compared with: the bible and the tree as the proposal saw them (`locked` = cards the owner edited by hand). */
export interface BibleBaseline {
  bible: Bible;
  rootId: string;
  nodes: readonly StructureNode[];
  locked: ReadonlySet<string>;
}
/** The baseline from the engine's view and the map tree; undefined while the plan has no bible yet. */
export function bibleBaseline(
  view: { bible?: Bible },
  tree: { rootId: string; nodes: readonly StructureNode[]; locked: ReadonlySet<string> }
): BibleBaseline | undefined {
  return view.bible ? { bible: view.bible, ...tree } : undefined;
}

/** The baseline the context of a chat turn carries (undefined when that turn was not made at the plan gate or sent no bible). */
export function baselineOfContext(plan: MapChatContext["bookPlan"] | undefined): BibleBaseline | undefined {
  return plan?.bible && !plan.busy
    ? { bible: plan.bible, rootId: plan.rootId, nodes: plan.nodes, locked: new Set(plan.locked) }
    : undefined;
}
/** The chat's structure changes as engine edits (one structure op each); ids are fresh per call. */
export function structureEdits(
  items: readonly ChatStructureItem[],
  baseline: BibleBaseline,
  stamp = Date.now().toString(36)
): BibleEdit[] {
  return chatStructureOps(items, baseline, stamp).map(op => ({ kind: "structure" as const, op }));
}

/** Above this many characters the bible is not sent whole (the chat says so and changes nothing). */
const BIBLE_CHAT_MAX = 60_000;
/**
 * The `bookPlan` a chat turn is sent: only while the plan waits at the gate. While the engine works (a drive, a plan edit) the plan is
 * `busy` and nothing is taken; a bible too long to send whole is `tooLarge`. Undefined at any other phase: the chat then runs as always.
 */
export function bookPlanChatInput(
  view: Pick<BookView, "data" | "bible" | "busy">,
  card: { title: string; settings: unknown },
  tree: { rootId: string; nodes: readonly StructureNode[]; locked: readonly string[] },
  opening?: string
): MapChatContextInput["bookPlan"] | undefined {
  const data = view.data;
  if (!data || data.phase !== "gate" || !view.bible) return undefined;
  const base = {
    runId: data.runId,
    phaseStartedAt: data.phaseStartedAt,
    title: card.title,
    settings: card.settings,
    rootId: tree.rootId,
    nodes: [...tree.nodes],
    locked: [...tree.locked],
    ...(opening ? { opening } : {})
  };
  if (view.busy) return { ...base, busy: true };
  if (JSON.stringify(view.bible).length > BIBLE_CHAT_MAX) return { ...base, tooLarge: true };
  return { ...base, bible: view.bible };
}

/** The card labels follow the UI language (the cards are chat UI, not note text). */
const LABEL = {
  get through() {
    return t("ui.map_chat_book_label_through");
  },
  get reader() {
    return t("ui.map_chat_book_label_reader");
  },
  get goal() {
    return t("ui.map_chat_book_label_goal");
  },
  get architecture() {
    return t("ui.map_chat_book_label_architecture");
  },
  get thesis() {
    return t("ui.map_chat_book_label_thesis");
  },
  get covers() {
    return t("ui.map_chat_book_label_covers");
  },
  get role() {
    return t("ui.map_chat_book_label_role");
  },
  get bridge() {
    return t("ui.map_chat_book_label_bridge");
  },
  get threads() {
    return t("ui.map_chat_book_label_threads");
  },
  get voice() {
    return t("ui.map_chat_book_label_voice");
  },
  get style() {
    return t("ui.map_chat_book_label_style");
  },
  get terms() {
    return t("ui.map_chat_book_label_terms");
  },
  get examples() {
    return t("ui.map_chat_book_label_examples");
  }
};
const join = (items: readonly string[]): string => items.join(t("ui.map_chat_count_separator"));
const voiceText = (v: Bible["voice"]): string => join([v.sample, ...v.rules].filter(Boolean));
const styleText = (s: Bible["style"]): string => join([s.years, s.numerals, s.quotes ?? ""].filter(Boolean));

/** One field of a card: undefined when the edit leaves it as it is. */
function field(label: string, before: string, after: string | undefined) {
  return after === undefined || after === before ? [] : [{ label, before, after, ...partsField(before, after) }];
}

/**
 * One card per changed chapter or for the book (only the fields that really change), then one lines card for the structure changes with
 * what the rules refuse and the cost. No entry at all returns undefined.
 */
export function bibleEditDiff(edits: readonly BibleEdit[], baseline: BibleBaseline): MapChatPlanDiffCard[] | undefined {
  const { bible } = baseline;
  const cards: MapChatPlanDiffCard[] = [];
  for (const edit of edits) {
    if (edit.kind === "book") {
      const fields = [
        ...field(LABEL.through, bible.through, edit.through),
        ...field(LABEL.reader, bible.reader, edit.reader),
        ...field(LABEL.goal, bible.goal, edit.goal),
        ...field(LABEL.architecture, bible.architecture, edit.architecture),
        ...field(
          LABEL.threads,
          join(bible.threads.map(x => x.name)),
          edit.threads && join(edit.threads.map(x => x.name))
        ),
        ...field(LABEL.voice, voiceText(bible.voice), edit.voice && voiceText(edit.voice)),
        ...field(LABEL.style, styleText(bible.style), edit.style && styleText(edit.style)),
        ...field(
          LABEL.terms,
          join(bible.terms.map(x => x.canonical)),
          edit.terms && join(edit.terms.map(x => x.canonical))
        )
      ];
      if (fields.length) cards.push({ title: t("ui.map_chat_book_plan_title"), fields, place: "first" });
    } else if (edit.kind === "chapter") {
      const chapter = bible.chapters.find(c => c.id === edit.chapterId);
      if (!chapter) continue;
      const example = (list: readonly { name: string; angle: string }[]): string =>
        join(list.map(x => `${x.name}：${x.angle}`));
      const fields = [
        ...field(LABEL.thesis, chapter.thesis, edit.thesis),
        ...field(LABEL.covers, join(chapter.covers), edit.covers && join(edit.covers)),
        ...field(LABEL.role, chapter.role, edit.role),
        ...field(LABEL.examples, example(chapter.examples), edit.examples && example(edit.examples)),
        ...field(LABEL.bridge, chapter.bridge ?? "", edit.bridge)
      ];
      if (fields.length) cards.push({ title: chapter.title, fields });
    }
  }
  const ops = edits.flatMap((e): StructureOp[] => (e.kind === "structure" ? [e.op] : []));
  const structure = ops.length ? structureCard(ops, baseline) : undefined;
  if (structure) cards.push(structure);
  return cards.length ? cards : undefined;
}

/** Why the structure rules refuse a change, in the owner's words (`name` is the card's title). */
export function structureRefusal(code: string, name: string): string {
  return code === "locked"
    ? t("ui.map_chat_skip_book_struct_locked_0", name)
    : code === "has_children"
      ? t("ui.map_chat_skip_book_struct_children_0", name)
      : t("ui.map_chat_skip_book_struct_rules");
}

/** The structure changes as one card: a line per change that would be applied, what the rules already refuse, then the cost. */
function structureCard(ops: StructureOp[], baseline: BibleBaseline): MapChatPlanDiffCard | undefined {
  const { rootId, nodes } = baseline;
  if (!nodes.length) return undefined;
  const sim = simulateStructure({ rootId, nodes }, ops, baseline.locked);
  const names = new Map(nodes.map(node => [node.id, node.title]));
  for (const a of sim.applied) if (a.op.kind === "add") names.set(a.op.ref, a.op.title);
  const nameOf = (id: string): string => names.get(id) ?? "";
  const before = placer(rootId, nodes, nameOf);
  const after = placer(rootId, sim.result, nameOf);
  const lines: { text: string; small?: boolean }[] = sim.applied.map(a => ({
    text: itemText(a, nameOf(a.op.kind === "add" ? a.op.ref : a.op.card), rootId, before, after, nameOf)
  }));
  if (sim.applied.some(a => a.op.kind === "remove" || a.op.kind === "merge"))
    lines.push({ text: t("ui.map_chat_book_struct_archive_note"), small: true });
  if (sim.overCap) lines.push({ text: t("ui.map_chat_book_struct_over_cap_0", ops.length) });
  for (const rejected of sim.rejected)
    lines.push({
      text: structureRefusal(rejected.code, rejected.op.kind === "add" ? rejected.op.title : nameOf(rejected.op.card))
    });
  const cards = affectedCards(rootId, nodes, sim.result, sim.applied).size;
  return {
    title: t("ui.map_chat_book_struct_title"),
    fields: [],
    place: "last",
    lines,
    ...(sim.applied.length
      ? { note: cards ? t("ui.map_chat_book_struct_cost_0_1", cards, cards) : t("ui.map_chat_book_struct_cost_none") }
      : {})
  };
}

/** Why the engine turned the edits down, in the owner's words (`wrong_phase` = the book has started, `busy`). */
function refusalText(code: string): string {
  return code === "wrong_phase"
    ? t("ui.map_chat_skip_book_started")
    : code === "busy"
      ? t("ui.map_chat_skip_book_busy")
      : bookOutcomeText(code);
}
/** Applies the edits through the engine; a refusal is told in the old sentences. Resolves to whether they went through. */
export async function applyBibleEdits(
  run: Pick<BookRun, "editPlan">,
  edits: BibleEdit[],
  notify: (message: string) => void
): Promise<boolean> {
  try {
    const out = await run.editPlan(edits);
    if (!out.ok) {
      notify(refusalText(out.code));
      return false;
    }
    if (out.skipped) notify(t("ui.map_chat_skip_book_cards"));
    return true;
  } catch {
    notify(bookOutcomeText("failed"));
    return false;
  }
}

/**
 * One `edit_book_plan` or `edit_book_structure` reply applied as a chat outcome. Nothing is written when the run is not the one (or no
 * longer at the gate of the one) the proposal was made for; what the engine skips (locked or no longer fitting) is told on the line.
 */
export async function applyBookChat(
  run: Pick<BookRun, "state" | "editPlan">,
  edits: BibleEdit[],
  plan: MapChatContext["bookPlan"] | undefined,
  label: (applied: number) => string
): Promise<ChatOutcome> {
  const skipped = (reason: string): ChatOutcome => ({ status: "skipped", reason });
  const data = run.state().data;
  if (
    !plan ||
    plan.busy ||
    !data ||
    data.phase !== "gate" ||
    data.runId !== plan.runId ||
    data.phaseStartedAt !== plan.phaseStartedAt
  )
    return skipped(t("ui.map_chat_skip_book_started"));
  try {
    const out = await run.editPlan(edits);
    if (!out.ok) return skipped(refusalText(out.code));
    if (!out.applied) return skipped(t("ui.map_chat_skip_book_cards"));
    return {
      status: "done",
      loud: true,
      label: label(out.applied),
      ...(out.skipped ? { note: t("ui.map_chat_skip_book_cards") } : {})
    };
  } catch {
    return { status: "failed", reason: bookOutcomeText("failed") };
  }
}

/** One run of a field's text: kept as it was, struck out, or added. */
export interface DiffPart {
  kind: "same" | "del" | "ins";
  text: string;
}
/** A text cut after each clause or list mark, so a changed sentence or list item is one piece. */
function pieces(text: string): string[] {
  return text.match(/[^。！？；、，,.;!?\n]+[。！？；、，,.;!?\n]*|[。！？；、，,.;!?\n]+/g) ?? [];
}
/** A piece compared without its marks and spaces, so the last list item and the same item followed by a separator match. */
const key = (piece: string): string => piece.replace(/[。！？；、，,.;!?\s]+/g, "");
/** Above this many piece pairs the comparison is skipped and the card shows the whole before and after. */
const MAX_CELLS = 40000;
/**
 * Before and after as runs of kept, struck-out and added pieces (longest common subsequence over clauses and list items); runs of one
 * kind are joined. Undefined when either text is empty or too long to compare.
 */
export function diffParts(before: string, after: string): DiffPart[] | undefined {
  const a = pieces(before);
  const b = pieces(after);
  if (!a.length || !b.length || a.length * b.length > MAX_CELLS) return undefined;
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i][j] = key(a[i]) === key(b[j]) ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const parts: DiffPart[] = [];
  const push = (kind: DiffPart["kind"], text: string): void => {
    const last = parts[parts.length - 1];
    if (last?.kind === kind) last.text += text;
    else parts.push({ kind, text });
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && key(a[i]) === key(b[j])) {
      push("same", b[j++]);
      i++;
    } else if (i < a.length && (j >= b.length || lcs[i + 1][j] >= lcs[i][j + 1])) push("del", a[i++]);
    else push("ins", b[j++]);
  }
  return parts;
}
/** `parts` for a field only when it keeps something (a full rewrite is shown whole). */
function partsField(before: string, after: string): { parts?: DiffPart[] } {
  const parts = diffParts(before, after);
  return parts?.some(part => part.kind === "same") ? { parts } : {};
}
