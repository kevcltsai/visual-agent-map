import type { TranslationKey } from "../../i18n";
import { t } from "../../i18n";
import { effectiveOrder, mapDifference, readBookRole, readPipelineStage } from "../../core/book/state";
import { simulateStructure, undoClosure } from "../../core/book/structure";
import type { Outcome, BookView, WorkStep } from "../../core/book/book-run";
import type {
  AppliedOp,
  BookPhase,
  BookRole,
  BookRunData,
  ChapterState,
  PipelineStage,
  StructureNode
} from "../../core/book/types";

/**
 * Picture-book screen parts rendered from a {@link BookView} (4b): the map's top progress bar, the card badges and the refusal messages.
 * Copied from the earlier screen so every class, text and element stays the same; only what feeds it changed. Everything here is drawn only
 * for a map that has a book (`bookPipeline`); a map without it never reaches these functions. Text never relies on color alone.
 */

export type BookBarMode = "planning" | "gate" | "writing" | "done" | "stopped" | "budget" | "changed" | "legacy";

export interface BookBarState {
  mode: BookBarMode;
  /** The phase the run is in (the stopped line names it). */
  phase: BookPhase;
  total: number;
  counts: Record<PipelineStage | "pending", number>;
  budget: { used: number; limit: number };
  /** The run paused because the map's cards changed: how many chapters were added and removed (counts only, never ids). */
  /** `reordered`: a finished book whose map has the same chapters in another order (no count to show). */
  mapChange?: { added: number; missing: number; reordered?: true };
  /** The neutral code of why the run stopped by itself; the bar shows it in words and offers "retry". */
  failure?: string;
  /** What the run is doing right now (memory only; absent while nothing runs). */
  current?: BookCurrent;
  /** A single-card rerun is in progress (memory only): the bar keeps its stop button; the card itself says "working". */
  rerun?: true;
  /** The AI proofread in numbers: chapters in their proofread now, places fixed so far, and the open issues. */
  ai: { fixing: number; open: number; fixed: number };
  /** A finished book with open problems another editor round could fix: what the "fix again" button and its card say (absent: no button). */
  fixAgain?: { chapters: number; items: number; calls: number; stubborn: number; statusItems: number; book: boolean };
  /** At the gate only: what the editor changed in the book's structure (absent when it changed nothing and refused nothing). */
  structureEdit?: BookStructureEditView;
}
/** One structure change as the gate lists it. Every text here is the editor's own (untrusted): it is drawn as plain text only. */
export interface BookStructureItem {
  id: string;
  kind: "add" | "remove" | "merge" | "move" | "rename";
  /** The change in one sentence (card names and where it went). */
  text: string;
  reason: string;
  undone: boolean;
  /** Later changes that lean on this one: undoing this one undoes them too. */
  dependents: { id: string; kind: BookStructureItem["kind"]; title: string }[];
  /** Where a removed or merged card's note was parked. */
  archivedPath?: string;
}
export interface BookStructureEditView {
  /** Names this set of changes (run, applied and refused ops): an "accept" given to it is dropped when the editor changes something new. */
  key: string;
  items: BookStructureItem[];
  /** Changes that stand (not undone). */
  active: number;
  /** Proposals not applied: over the cap, or counted by why. */
  notApplied?: { overCap: boolean; locked: number; other: number };
}
export interface BookCurrent {
  /** The whole-book plan, or a chapter step. */
  step: "global" | WorkStep;
  /** 1-based position in the reading order; absent for the whole-book plan. */
  chapter?: number;
}

const FAILURE_KEY: Record<string, TranslationKey> = {
  invalid_reply: "ui.book_fail_invalid_reply",
  backup_failed: "ui.book_fail_backup",
  discarded: "ui.book_fail_discarded",
  ai_locked: "ui.ai_locked_notice",
  card_removed: "ui.book_fail_card_removed",
  missing: "ui.book_fail_card_removed",
  no_body: "ui.book_fail_no_body",
  nothing_written: "ui.book_fail_nothing_written"
};
/** The engine's failure codes (`plan_<why>`, `editor_<why>`, ...) read by their reason; a reply that was not valid JSON is the format failure. */
const failureReason = (code: string): string => {
  const why = code.replace(/^(?:plan|editor|research|draft|revise|proof)_/, "");
  return why === "bad_json" || why === "invalid_reply" ? "invalid_reply" : why;
};
/** A failure code in words (the code itself is never shown; an unknown one reads as an unexpected error). */
export const bookFailureText = (code: string): string => t(FAILURE_KEY[failureReason(code)] ?? "ui.book_fail_other");

const PHASE_KEY: Record<BookPhase, TranslationKey> = {
  planning: "ui.book_phase_planning",
  gate: "ui.book_phase_gate1",
  drafting: "ui.book_phase_writing",
  revising: "ui.book_phase_writing",
  editing: "ui.book_phase_writing",
  proofing: "ui.book_phase_writing",
  done: "ui.book_phase_done"
};

/** A chapter's run state as the card's stage word (the card's own `pipeline-stage` field says the same to the reader). */
const STAGE_OF_STATE: Record<ChapterState, PipelineStage | undefined> = {
  planned: "planned",
  researched: "planned",
  drafted: "written",
  revised: "written",
  edited: "written",
  proofed: "checked",
  "needs-review": "needs-review",
  "hand-edited": "needs-review",
  kept: "needs-review",
  removed: undefined
};

/**
 * What the bar shows, from the run's view. `mapIds` (the map's cards in reading order): a run paused for a map change counts what differs
 * now, so a card added or removed after the pause is counted at once. `titleOf`: the card's title (structure list sentences).
 * Undefined when the map has no readable book (nothing to draw); a v1 book that was not finished reads as "legacy".
 */
export function bookBarState(
  view: BookView,
  mapIds?: readonly string[],
  titleOf?: (nodeId: string) => string | undefined
): BookBarState | undefined {
  const data = view.data;
  if (!data)
    return view.kind === "legacy"
      ? {
          mode: "legacy",
          phase: "planning",
          total: 0,
          counts: countStages([]),
          budget: { used: 0, limit: 0 },
          ai: { fixing: 0, open: 0, fixed: 0 }
        }
      : undefined;
  const order = effectiveOrder(data);
  const counts = countStages(order.map(id => STAGE_OF_STATE[data.chapters[id]?.state]));
  const { phase, status, pauseReason } = data;
  const active = view.running;
  const writingLike = phase === "drafting" || phase === "revising" || phase === "editing" || phase === "proofing";
  const interrupted = (phase === "planning" || writingLike) && !active;
  const mapChange =
    status === "stopped" && pauseReason === "map" && !active
      ? mapIds
        ? countChange(mapDifference(data, mapIds))
        : { added: data.changed?.added.length ?? 0, missing: data.changed?.missing.length ?? 0 }
      : undefined;
  // Waiting at the gate, or a finished book: the same wording shows a map that differs from the book's chapters (a line only; nothing
  // is planned again on its own).
  const gateChange =
    !mapChange && mapIds && (phase === "done" || (!active && status !== "stopped" && phase === "gate"))
      ? countChange(mapDifference(data, mapIds))
      : undefined;
  // A finished book whose chapters only moved (a topic moved, nothing added or removed): the same line, without counts.
  const reordered =
    phase === "done" && gateChange && !gateChange.added && !gateChange.missing && mapIds
      ? sameOrder(order, mapIds)
        ? undefined
        : { added: 0, missing: 0, reordered: true as const }
      : undefined;
  const mode: BookBarMode = mapChange
    ? "changed"
    : phase === "done"
      ? "done" // the engine ends a finished book as status "stopped", phase "done": that is done, not stopped
      : status === "stopped" && pauseReason === "budget"
        ? "budget"
        : status === "stopped" || interrupted
          ? "stopped"
          : writingLike
            ? "writing"
            : phase === "gate"
              ? "gate"
              : phase;
  const current = mode === "planning" || mode === "writing" ? currentOf(data, view) : undefined;
  const steps = Object.values(view.working);
  const open = (view.open?.length ?? 0) + order.filter(id => data.chapters[id]?.state === "needs-review").length;
  const fixed = (view.timing.editor_applied ?? 0) + (view.timing.proof_applied ?? 0);
  const fixAgain =
    mode === "done" && !view.busy && open
      ? { chapters: 0, items: open, calls: 1 + order.length, stubborn: 0, statusItems: 0, book: true }
      : undefined;
  return {
    mode,
    phase,
    total: order.length,
    counts,
    budget: data.budget,
    ai: { fixing: steps.filter(w => w.step === "proof").length, open, fixed },
    ...(current ? { current } : {}),
    ...(steps.some(w => w.rerun) ? { rerun: true as const } : {}),
    ...(fixAgain ? { fixAgain } : {}),
    ...(mapChange ? { mapChange } : {}),
    ...(gateChange && (gateChange.added || gateChange.missing) ? { mapChange: gateChange } : {}),
    ...(reordered ? { mapChange: reordered } : {}),
    ...(mode === "gate" ? structureEditField(data, titleOf) : {}),
    ...(mode === "stopped" && pauseReason === "failed" && data.failureCode ? { failure: data.failureCode } : {})
  };
}

/** The gate's structure list: one item per applied change (reading the saved ops and the tree before), or nothing when the editor changed and refused nothing. */
function structureEditField(
  data: BookRunData,
  titleOf?: (nodeId: string) => string | undefined
): { structureEdit?: BookStructureEditView } {
  const edit = data.structureEdit;
  if (!edit || (!edit.applied.length && !edit.rejected.length && !edit.overCap)) return {};
  const undone = new Set(edit.undone ?? []);
  const names = new Map<string, string>(edit.before.nodes.map(n => [n.id, n.title]));
  for (const a of edit.applied) if (a.op.kind === "add") names.set(a.op.ref, a.op.title);
  const nameOf = (id: string): string => titleOf?.(id) ?? names.get(id) ?? "";
  const before = placer(edit.before.rootId, edit.before.nodes, nameOf);
  const placeAfter = (ops: readonly AppliedOp[]): ReturnType<typeof placer> =>
    placer(
      edit.before.rootId,
      simulateStructure(
        edit.before,
        ops.map(a => a.op),
        new Set()
      ).result,
      nameOf
    );
  // An undone change is not in the tree any more: a later change is shown against the tree without it, and an undone one against the changes up to it.
  const afterActive = placeAfter(edit.applied.filter(a => !undone.has(a.id)));
  const items: BookStructureItem[] = edit.applied.map((a, index) => {
    const { op } = a;
    const after = undone.has(a.id)
      ? placeAfter(edit.applied.slice(0, index + 1).filter(x => x.id === a.id || !undone.has(x.id)))
      : afterActive;
    const id = op.kind === "add" ? op.ref : op.card;
    const archivedPath =
      (op.kind === "merge" || op.kind === "remove") && edit.archived ? edit.archived[op.card] : undefined;
    const dependents = [...undoClosure(edit.applied, [a.id], edit.before.rootId)]
      .filter(other => other !== a.id && !undone.has(other))
      .map(other => edit.applied.find(x => x.id === other) as AppliedOp)
      .map(x => ({ id: x.id, kind: x.op.kind, title: x.op.kind === "add" ? x.op.title : nameOf(x.op.card) }));
    return {
      id: a.id,
      kind: op.kind,
      text: itemText(a, nameOf(id), edit.before.rootId, before, after, nameOf),
      reason: op.reason,
      undone: undone.has(a.id),
      dependents,
      ...(archivedPath ? { archivedPath } : {})
    };
  });
  const active = items.filter(i => !i.undone);
  const rejected = edit.rejected;
  const locked = rejected.filter(r => r.code === "locked").length;
  const notApplied =
    edit.overCap || rejected.length
      ? { overCap: edit.overCap === true, locked, other: rejected.length - locked }
      : undefined;
  return {
    structureEdit: {
      key: [edit.runId, ...edit.applied.map(a => a.id), ...rejected.map(r => r.id)].join("|"),
      items,
      active: active.length,
      ...(notApplied ? { notApplied } : {})
    }
  };
}

/**
 * Where a card sits in a tree, in words: "preface", "chapter 3", or "the sections of <chapter>". The root is the preface, a card under the
 * root a chapter (numbered in the tree's order), anything deeper a section of its chapter.
 */
export function placer(rootId: string, nodes: readonly StructureNode[], nameOf: (id: string) => string) {
  const parentOf = new Map(nodes.map(n => [n.id, n.parentId]));
  const chapters = nodes.filter(n => n.parentId === rootId).map(n => n.id);
  return (id: string): string => {
    if (id === rootId) return t("ui.book_struct_place_preface");
    if (!parentOf.has(id)) return "";
    let at: string = id;
    const seen = new Set<string>();
    while (parentOf.get(at) !== rootId) {
      const up = parentOf.get(at);
      if (!up || seen.has(at)) return "";
      seen.add(at);
      at = up;
    }
    return at === id
      ? t("ui.book_struct_place_chapter_0", chapters.indexOf(id) + 1)
      : t("ui.book_struct_place_section_0", nameOf(at));
  };
}

export function itemText(
  a: AppliedOp,
  title: string,
  rootId: string,
  before: (id: string) => string,
  after: (id: string) => string,
  nameOf: (id: string) => string
): string {
  const { op } = a;
  if (op.kind === "add")
    return op.parent === rootId
      ? t("ui.book_struct_add_chapter_0_1", after(op.ref), op.title)
      : t("ui.book_struct_add_section_0_1", nameOf(op.parent), op.title);
  if (op.kind === "rename") return t("ui.book_struct_rename_0_1", a.before.title, op.title);
  if (op.kind === "merge") return t("ui.book_struct_merge_0_1_2", title, before(op.card), nameOf(op.into));
  if (op.kind === "remove") return t("ui.book_struct_remove_0_1", title, before(op.card));
  const from = before(op.card);
  const to = after(op.card);
  return from === to ? t("ui.book_struct_move_same_0", title) : t("ui.book_struct_move_0_1_2", title, from, to);
}

/** A count in its singular form for 1 (`…_one`) and plural otherwise (`…_0`); en needs it, zh reads the same either way. */
const counted = (k: number, one: TranslationKey, many: TranslationKey): string => (k === 1 ? t(one) : t(many, k));

/** Whether the map lists the book's chapters in the book's order (cards that are not chapters are skipped). */
const sameOrder = (order: readonly string[], mapIds: readonly string[]): boolean => {
  const chapters = new Set(order);
  return mapIds.filter(id => chapters.has(id)).join("\n") === order.join("\n");
};
const mapChangeText = (change: NonNullable<BookBarState["mapChange"]>): string =>
  change.reordered ? t("ui.book_map_reordered") : t("ui.book_map_changed_0_1", change.added, change.missing);

const countChange = (change: { added: string[]; missing: string[] }): { added: number; missing: number } => ({
  added: change.added.length,
  missing: change.missing.length
});

/**
 * The card named in the progress sentence: the earliest chapter in the reading order that is being worked on. While nothing names a chapter
 * (the whole-book plan, the editor pass) the chapter is left out.
 */
function currentOf(data: BookRunData, view: BookView): BookCurrent | undefined {
  if (!view.running) return undefined;
  const order = effectiveOrder(data);
  const first = order.findIndex(id => view.working[id]);
  if (first < 0) return data.phase === "planning" ? { step: "global" } : undefined;
  return { step: view.working[order[first]].step, chapter: first + 1 };
}

function countStages(stages: (PipelineStage | undefined)[]): Record<PipelineStage | "pending", number> {
  const counts = { pending: 0, planned: 0, written: 0, checked: 0, "needs-review": 0 };
  for (const stage of stages) counts[stage ?? "pending"]++;
  return counts;
}

export interface BookBarActions {
  stop: () => void;
  /** "Book settings": a read-only view of the book's seven settings, drawn before the stop button (one per bar); a bar drawn without it shows none. */
  showSettings?: () => void;
  resume: () => void;
  /** "Reconfigure and start over" (a run stopped in any phase before done); a bar drawn without it shows no such button. */
  restart?: () => void;
  /** The map changed: "plan again" (the restart path) and "carry on as before"; the bar shows both only in that state. */
  mapChanged?: { replan: () => void; keep: () => void };
  /** "Give up this book" (stopped, legacy) and "remove the picture book" (done): the in-bar confirmation card; a bar drawn without it shows no such button. */
  abandon?: { asking: boolean; ask: () => void; cancel: () => void; confirm: () => void };
  addBudget: () => void;
  /** At the gate: "direction is right, start writing". */
  confirmGate1: () => void;
  /** A finished book: "see what is still open" (opens the closing page). */
  openIssues?: () => void;
  /** A finished book with open problems: "fix again" and its in-bar confirmation card; a bar drawn without it shows no such button. */
  fixAgain?: { asking: boolean; ask: () => void; cancel: () => void; confirm: () => void };
  /** A card rerun found a hand-edited chapter; the bar asks once before it overwrites it. */
  rerunAsk?: { cancel: () => void; confirm: () => void; focus?: "go" | "opener" };
  /** The plan review's structure list: undo some changes (by id); open a parked note by its path. */
  undoStructure?: (ids: string[]) => void;
  openArchived?: (path: string) => void;
  /** The structure list folds to one line ("N changes · show"); `expanded` opens its rows; once accepted the line is gone. */
  structureAccept?: { accepted: boolean; expanded: boolean; accept: () => void; toggle: () => void };
  /** An undo is running (every undo button waits) or just failed (the map is back as it was; one line says so). Kept by the view. */
  structureUndo?: "busy" | "failed";
}

export function bookTitleText(state: BookBarState): string {
  const word =
    state.mode === "stopped" || state.mode === "changed" || state.mode === "legacy"
      ? t("ui.book_phase_stopped")
      : state.mode === "budget"
        ? t("ui.book_phase_budget")
        : state.mode === "gate"
          ? t("ui.book_phase_plan_review")
          : t(PHASE_KEY[state.phase]);
  return t("ui.book_bar_title_0", word);
}

/** The top progress bar. `parent` is the map's toolbar; the caller decides it is a book map. */
export function renderBookBar(parent: HTMLElement, state: BookBarState, actions: BookBarActions): HTMLElement {
  const { counts, total } = state;
  const bar = parent.createDiv("vam-book-bar");
  bar.dataset.mode = state.mode;
  bar.setAttr("role", "group");
  bar.setAttr("aria-label", t("ui.book_bar_label"));
  const top = bar.createDiv("vam-book-bar-top");
  top.createEl("b", { cls: "vam-book-bar-title", text: bookTitleText(state) });
  // Stopped and budget runs keep their one sentence; every other state is told by the stage list below.
  if (state.mode === "budget" || state.mode === "stopped")
    top.createSpan({
      cls: "vam-book-bar-counts",
      text:
        state.mode === "budget"
          ? t("ui.book_budget_used_up_0_1", state.budget.used, state.budget.limit)
          : state.failure
            ? t("ui.book_failed_at_0_1", t(PHASE_KEY[state.phase]), bookFailureText(state.failure))
            : t("ui.book_stopped_done_cards_0_1", settledCount(state), total)
    });
  const buttons = top.createDiv("vam-book-bar-actions");
  // A v1 book that was not finished cannot be continued: one sentence and the way out.
  if (state.mode === "legacy") top.createSpan({ cls: "vam-book-bar-counts", text: t("ui.book_legacy_notice") });
  if (state.mode === "changed" && state.mapChange) {
    top.createSpan({
      cls: "vam-book-bar-counts vam-book-map-changed",
      text: t("ui.book_map_changed_0_1", state.mapChange.added, state.mapChange.missing)
    });
    buttons.setAttr("role", "group");
    buttons.setAttr("aria-label", t("ui.book_map_changed_0_1", state.mapChange.added, state.mapChange.missing));
    if (actions.mapChanged) {
      makeButton(buttons, t("ui.book_map_replan"), "mod-cta vam-book-map-replan", actions.mapChanged.replan);
      makeButton(buttons, t("ui.book_map_keep"), "vam-book-map-keep", actions.mapChanged.keep);
    }
    makeButton(buttons, t("ui.book_stop"), "vam-book-stop", actions.stop);
  }
  if ((state.mode === "gate" || state.mode === "done") && state.mapChange)
    top.createSpan({ cls: "vam-book-bar-counts vam-book-map-changed", text: mapChangeText(state.mapChange) });
  // The plan review: one way on (start writing) and one sentence on how to change the plan.
  if (state.mode === "gate")
    makeButton(buttons, t("ui.book_bar_plan_go"), "mod-cta vam-book-confirm", actions.confirmGate1);
  if (state.mode === "done") {
    top.createSpan({
      cls: "vam-book-bar-counts vam-book-done-counts",
      text: t(
        "ui.book_bar_done_0_1_2",
        counted(total, "ui.book_bar_chapters_one", "ui.book_bar_chapters_0"),
        counted(state.ai.fixed, "ui.book_bar_places_one", "ui.book_bar_places_0"),
        state.ai.open
      )
    });
    if (actions.openIssues)
      makeButton(buttons, t("ui.book_bar_open_issues"), "vam-book-link vam-book-open-issues", actions.openIssues);
    if (actions.fixAgain && state.fixAgain) {
      const again = makeButton(buttons, t("ui.book_fix_again"), "vam-book-fix-again", actions.fixAgain.ask);
      again.setAttr("aria-expanded", String(actions.fixAgain.asking));
    }
  }
  if (state.mode === "budget") {
    makeButton(buttons, t("ui.book_add_budget"), "mod-cta vam-book-add-budget", actions.addBudget);
    makeButton(buttons, t("ui.book_stop"), "vam-book-stop", actions.stop);
  } else if (state.mode === "stopped") {
    makeButton(
      buttons,
      t(state.failure ? "ui.book_retry" : "ui.book_resume"),
      "mod-cta vam-book-resume",
      actions.resume
    );
    if (actions.restart && state.phase !== "done")
      makeButton(buttons, t("ui.book_restart"), "vam-book-restart", actions.restart);
  } else if (state.mode === "planning" || state.mode === "writing")
    makeButton(buttons, t("ui.book_stop"), "vam-book-stop", actions.stop);
  // At the gate nothing runs unless a card rerun does (its own stop is below); stopping only holds the run.
  else if (state.mode === "gate" && !state.rerun) makeButton(buttons, t("ui.book_stop"), "vam-book-stop", actions.stop);
  if (state.rerun && state.mode !== "planning" && state.mode !== "writing")
    makeButton(buttons, t("ui.book_stop"), "vam-book-stop", actions.stop);
  // Wherever a stop button is drawn, "book settings" sits right before the first one.
  const firstStop = buttons.querySelector(".vam-book-stop");
  if (actions.showSettings && firstStop) {
    const settings = makeButton(buttons, t("ui.book_settings_view"), "vam-book-settings-view", actions.showSettings);
    buttons.insertBefore(settings, firstStop);
  }
  const mayAbandon =
    state.mode === "stopped" || state.mode === "budget" || state.mode === "done" || state.mode === "legacy";
  if (actions.abandon && mayAbandon) {
    const abandon = actions.abandon;
    const ask = makeButton(
      buttons,
      t(state.mode === "done" ? "ui.book_remove" : "ui.book_abandon"),
      "vam-book-abandon",
      abandon.ask
    );
    ask.setAttr("aria-expanded", String(abandon.asking));
  }
  if (actions.abandon?.asking && mayAbandon) {
    const abandon = actions.abandon;
    // A finished book is not given up: its own words, and the confirm is not a warning.
    const done = state.mode === "done";
    const title = t(done ? "ui.book_remove_title" : "ui.book_abandon_title");
    const card = bar.createDiv("vam-book-abandon-card");
    card.setAttr("role", "group");
    card.setAttr("aria-label", title);
    card.createEl("b", { text: title });
    card.createEl("p", { text: t(done ? "ui.book_remove_body" : "ui.book_abandon_body") });
    const row = card.createDiv("vam-book-abandon-actions");
    makeButton(row, t("ui.cancel"), "vam-book-abandon-cancel", abandon.cancel);
    makeButton(
      row,
      t(done ? "ui.book_remove" : "ui.book_abandon_confirm"),
      `${done ? "mod-cta" : "mod-warning"} vam-book-abandon-confirm`,
      abandon.confirm
    );
  }
  if (actions.fixAgain?.asking && !actions.abandon?.asking && state.fixAgain)
    renderFixAgainCard(bar, state.fixAgain, actions.fixAgain);
  if (state.mode === "legacy") return bar;
  if (state.mode === "gate") bar.createDiv("vam-book-plan-hint").createEl("b", { text: t("ui.book_bar_plan_hint") });
  if (state.mode === "gate" && state.structureEdit && !actions.structureAccept?.accepted)
    renderStructureEdit(bar, state.structureEdit, actions);
  if ((state.mode === "writing" || state.mode === "done" || state.mode === "stopped") && actions.rerunAsk)
    renderAsk(
      bar,
      "vam-book-rerun-ask",
      t("ui.book_rerun_overwrite_ask"),
      t("ui.book_rerun_overwrite_go"),
      actions.rerunAsk
    );
  const progressText = bookProgressText(state);
  renderProgressLine(bar, state);
  // The plan review has nothing finished to show: no track, so the map starts right under the bar.
  if (state.mode === "gate") return bar;
  // The fill is finished chapters only (proofread, or stopped for a person): planned or written ones do not count yet.
  const track = bar.createDiv("vam-book-track");
  track.setAttr("role", "progressbar");
  track.setAttr("aria-label", t("ui.book_bar_label"));
  track.setAttr("aria-valuemin", "0");
  track.setAttr("aria-valuemax", String(total));
  track.setAttr("aria-valuenow", String(settledCount(state)));
  track.setAttr("aria-valuetext", progressText);
  const segments: [string, number][] = [
    ["checked", counts.checked],
    ["needs-review", counts["needs-review"]]
  ];
  for (const [name, count] of segments) {
    if (!count || !total) continue;
    track.createSpan({ cls: `vam-book-seg is-${name}` }).style.width = `${(count / total) * 100}%`;
  }
  return bar;
}

const STRUCTURE_KIND_KEY: Record<BookStructureItem["kind"], TranslationKey> = {
  add: "ui.book_struct_kind_add",
  remove: "ui.book_struct_kind_remove",
  merge: "ui.book_struct_kind_merge",
  move: "ui.book_struct_kind_move",
  rename: "ui.book_struct_kind_rename"
};

/**
 * The plan review's structure changes, folded to one line ("N changes · show ▸" and "accept"); opened, each change with its reason
 * and an undo. Accepting removes the line. Plain text only: nothing here is rendered as Markdown or HTML.
 */
function renderStructureEdit(bar: HTMLElement, view: BookStructureEditView, actions: BookBarActions): void {
  const box = bar.createDiv("vam-book-structure");
  box.setAttr("role", "group");
  box.setAttr("aria-label", t("ui.book_struct_label"));
  const accept = actions.structureAccept;
  const busy = actions.structureUndo === "busy";
  // Without a fold state (no view memory) the list shows open, so nothing is hidden behind a button that cannot work.
  const expanded = !accept || accept.expanded || !view.items.length;
  if (view.items.length) {
    const head = box.createDiv("vam-book-structure-head");
    head.createSpan({
      cls: "vam-book-structure-sum",
      text: view.active ? t("ui.book_struct_head_0", view.active) : t("ui.book_struct_head_all_undone")
    });
    if (accept) {
      const toggle = makeButton(
        head,
        t(accept.expanded ? "ui.book_struct_hide" : "ui.book_struct_show"),
        "vam-book-link vam-book-structure-toggle",
        accept.toggle
      );
      toggle.setAttr("aria-expanded", String(accept.expanded));
      toggle.setAttr("aria-controls", "vam-book-structure-list");
      const button = makeButton(head, t("ui.book_struct_accept"), "vam-book-structure-accept", accept.accept);
      if (busy) button.setAttr("disabled", "true");
    }
  }
  if (!expanded) return;
  const list = box.createDiv("vam-book-structure-list");
  list.id = "vam-book-structure-list";
  const mayUndo = !!actions.undoStructure;
  for (const item of view.items) {
    const row = list.createDiv(`vam-book-structure-row${item.undone ? " is-undone" : ""}`);
    row.dataset.op = item.id;
    row.createSpan({ cls: `vam-book-structure-kind is-${item.kind}`, text: t(STRUCTURE_KIND_KEY[item.kind]) });
    const what = row.createDiv("vam-book-structure-what");
    what.createSpan({ cls: "vam-book-structure-text", text: item.text });
    if (item.undone) what.createSpan({ cls: "vam-book-structure-undone", text: ` ${t("ui.book_struct_undone")}` });
    const why = what.createDiv("vam-book-structure-why");
    if (item.reason) why.createSpan({ text: item.reason });
    if (item.archivedPath && actions.openArchived) {
      const path = item.archivedPath;
      const open = actions.openArchived;
      makeButton(why, t("ui.book_struct_open_archived"), "vam-book-link vam-book-structure-archived", () => open(path));
    }
    const dependents = item.undone ? [] : item.dependents;
    if (dependents.length) {
      const note = what.createDiv("vam-book-structure-dep");
      note.id = `vam-book-structure-dep-${item.id}`;
      note.setText(
        t(
          "ui.book_struct_dep_0",
          dependents.map(d => `${t(STRUCTURE_KIND_KEY[d.kind])}「${d.title}」`).join(t("ui.book_struct_join"))
        )
      );
    }
    if (!item.undone && mayUndo) {
      const undo = makeButton(row, t("ui.book_struct_undo"), "vam-book-structure-undo", () =>
        actions.undoStructure?.([item.id])
      );
      undo.setAttr("aria-label", t("ui.book_struct_undo_0", item.text));
      if (dependents.length) undo.setAttr("aria-describedby", `vam-book-structure-dep-${item.id}`);
      if (busy) undo.setAttr("disabled", "true");
    }
  }
  const na = view.notApplied;
  if (na) {
    const lines: string[] = [];
    if (na.overCap) lines.push(t("ui.book_struct_over_cap"));
    const reasons = [
      ...(na.locked ? [t("ui.book_struct_why_locked")] : []),
      ...(na.other ? [t("ui.book_struct_why_rules")] : [])
    ];
    if (reasons.length)
      lines.push(t("ui.book_struct_skipped_0_1", na.locked + na.other, reasons.join(t("ui.book_struct_join"))));
    for (const line of lines) list.createDiv("vam-book-structure-skipped").setText(line);
  }
  if (actions.structureUndo === "busy") {
    const line = list.createDiv("vam-book-structure-status");
    line.setAttr("role", "status");
    line.setText(t("ui.book_struct_busy"));
  } else if (actions.structureUndo === "failed") {
    const line = list.createDiv("vam-book-structure-status is-failed");
    line.setAttr("role", "status");
    line.setText(t("ui.book_struct_failed"));
  }
}

/** The "fix again" confirmation card: how many problems, the calls it costs, what will probably stay and what is not touched. Escape cancels. */
function renderFixAgainCard(
  bar: HTMLElement,
  plan: NonNullable<BookBarState["fixAgain"]>,
  ask: { cancel: () => void; confirm: () => void }
): void {
  const title = t("ui.book_fix_again_title");
  const card = bar.createDiv("vam-book-abandon-card vam-book-fix-again-card");
  card.setAttr("role", "group");
  card.setAttr("aria-label", title);
  card.createEl("b", { text: title });
  card.createEl("p", {
    text: plan.chapters
      ? t("ui.book_fix_again_body_0_1_2", plan.chapters, plan.items, plan.calls)
      : t("ui.book_fix_again_body_book_0_1", plan.items, plan.calls)
  });
  const note = plan.stubborn
    ? plan.statusItems
      ? t("ui.book_fix_again_note_0_1", plan.stubborn, plan.statusItems)
      : t("ui.book_fix_again_note_stubborn_0", plan.stubborn)
    : plan.statusItems
      ? t("ui.book_fix_again_note_status_0", plan.statusItems)
      : "";
  if (note) card.createEl("p", { cls: "vam-book-fix-again-note", text: note });
  const row = card.createDiv("vam-book-abandon-actions");
  makeButton(row, t("ui.cancel"), "vam-book-fix-again-cancel", ask.cancel);
  makeButton(row, t("ui.book_fix_again_go"), "mod-cta vam-book-fix-again-go", ask.confirm);
  card.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    event.preventDefault();
    ask.cancel();
  });
}

/** The in-bar question (no modal): a sentence, Cancel and the answer button; Escape cancels. Same card as the abandon one. */
function renderAsk(
  bar: HTMLElement,
  cls: string,
  question: string,
  goText: string,
  ask: { cancel: () => void; confirm: () => void; focus?: "go" | "opener" }
): void {
  const card = bar.createDiv(`vam-book-abandon-card ${cls}`);
  card.setAttr("role", "group");
  card.setAttr("aria-label", question);
  card.createEl("p", { text: question });
  const row = card.createDiv("vam-book-abandon-actions");
  makeButton(row, t("ui.cancel"), "vam-book-ask-cancel", ask.cancel);
  makeButton(row, goText, "mod-warning vam-book-ask-go", ask.confirm);
  card.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    event.preventDefault();
    ask.cancel();
  });
}

/** Chapters whose run is over (proofread, or stopped for a person): the "done" count of the one progress sentence. */
const settledCount = (state: BookBarState): number => state.counts.checked + state.counts["needs-review"];

/** The one sentence of the bar, as screen readers get it: while writing, the done count and then the chapter in work. */
export function bookProgressText(state: BookBarState): string {
  const at = writingAtText(state);
  return at ? `${progressMain(state)}${t("ui.book_progress_line_sep")}${at}` : progressMain(state);
}
/** The bar's sentence without the chapter in work: "Writing · 2/31 cards done"; the whole-book plan has its own words. */
function progressMain(state: BookBarState): string {
  const { total } = state;
  // Writing: how many are done (the fill below shows the same); the chapter in work is its own muted part.
  if (state.mode === "writing") return t("ui.book_progress_writing_cards_0_1", settledCount(state), total);
  const sentence = t("ui.book_progress_line_global");
  return total
    ? `${sentence}${t("ui.book_progress_line_sep")}${t("ui.book_progress_line_done_cards_0_1", settledCount(state), total)}`
    : sentence;
}
/** While writing: which card is in work, the muted half of the line ("now writing card 2"); nothing while no card is named. */
function writingAtText(state: BookBarState): string | undefined {
  if (state.mode !== "writing" || !state.current?.chapter) return undefined;
  return t("ui.book_progress_at_card_0", Math.min(state.current.chapter, Math.max(state.total, 1)));
}
function renderProgressLine(bar: HTMLElement, state: BookBarState): void {
  const running = state.mode === "planning" || state.mode === "writing";
  if (!running) return;
  const now = bar.createDiv("vam-book-now");
  now.createSpan({ cls: "vam-book-now-text", text: progressMain(state) });
  const at = writingAtText(state);
  if (at) now.createSpan({ cls: "vam-book-now-at", text: at });
  if (state.mode === "writing")
    now.createSpan({ cls: "vam-book-ai-counts", text: t("ui.book_bar_ai_0_1", state.ai.fixing, state.ai.open) });
}

function makeButton(parent: HTMLElement, text: string, cls: string, action: () => void): HTMLButtonElement {
  const button = parent.createEl("button", { cls, text });
  button.addEventListener("click", event => {
    event.stopPropagation();
    action();
  });
  return button;
}

/** The engine's refusal codes (`Outcome.code`) in the existing sentences; a code with no sentence of its own reads as a plain failure. */
const OUTCOME_KEY: Record<string, TranslationKey> = {
  busy: "ui.book_refused_busy",
  wrong_phase: "ui.book_refused_not_gate",
  map: "ui.book_refused_stale",
  missing: "ui.book_refused_missing",
  no_chapter: "ui.book_refused_missing",
  cancelled: "ui.book_refused_cancelled",
  stale: "ui.book_refused_stale",
  nothing: "ui.book_refused_nothing",
  exists: "ui.book_refused_exists",
  unusable: "ui.book_refused_unusable",
  legacy: "ui.book_legacy_notice",
  legacy_figure: "ui.book_refused_not_slot",
  blocked: "ui.book_refused_unsafe",
  locked: "ui.ai_locked_notice",
  budget: "ui.book_refused_budget",
  empty: "ui.book_refused_empty",
  no_body: "ui.book_fail_no_body"
};

/** A plain localized reason for an error that is not an engine refusal; the raw message (English, internal) is never shown. */
export function bookErrorReason(_error?: unknown): string {
  return t("ui.book_reason_failed");
}

/** The message for a refused entry call: the refusal's own sentence, or the generic one with a plain reason. */
export function bookOutcomeText(code: string): string {
  return Object.prototype.hasOwnProperty.call(OUTCOME_KEY, code)
    ? t(OUTCOME_KEY[code])
    : t("ui.book_failed_0", bookErrorReason());
}

/** Runs one engine entry; a refusal (or any error) is shown through `notify` instead of being thrown. Resolves to whether it went through. */
export async function runBookEntry(entry: () => Promise<Outcome>, notify: (message: string) => void): Promise<boolean> {
  try {
    const outcome = await entry();
    if (!outcome.ok) notify(bookOutcomeText(outcome.code));
    return outcome.ok;
  } catch (error) {
    notify(t("ui.book_failed_0", bookErrorReason(error)));
    return false;
  }
}

const STAGE_KEY: Record<PipelineStage | "pending", TranslationKey> = {
  pending: "ui.book_stage_pending",
  planned: "ui.book_stage_planned",
  written: "ui.book_stage_written",
  checked: "ui.book_stage_checked",
  "needs-review": "ui.book_stage_needs_review"
};
const ROLE_KEY: Record<BookRole, TranslationKey> = {
  intro: "ui.book_role_intro",
  body: "ui.book_role_body",
  gallery: "ui.book_role_gallery",
  closing: "ui.book_role_closing"
};
/** The step a failed chapter stopped in, by the engine's code prefix. */
const STEP_KEY: Record<string, TranslationKey> = {
  research: "ui.book_step_plan",
  draft: "ui.book_step_write",
  revise: "ui.book_step_write",
  write: "ui.book_step_write",
  proof: "ui.book_step_ai_proof"
};
const STEP_REASON_KEY: Record<string, TranslationKey> = {
  bad_json: "ui.book_reason_invalid_reply",
  stub: "ui.book_reason_failed",
  empty: "ui.book_reason_failed",
  provider: "ui.book_reason_failed",
  timeout: "ui.book_reason_failed",
  cancelled: "ui.book_reason_failed",
  failed: "ui.book_reason_failed",
  no_facts: "ui.book_reason_all_facts_unverified",
  no_body: "ui.book_reason_no_body"
};

/**
 * Turns the chapter's `pipeline-issue` into the sentence shown on the card: a step failure the engine coded (`draft_bad_json`, `proof_empty`,
 * `write_failed`) reads by its step and reason; anything else is the editor's or proofreader's own one-line problem, shown as plain text.
 */
export function bookIssueText(issue: string): string {
  const coded = /^(research|draft|revise|write|proof)_([a-z_]+)$/.exec(issue.trim());
  if (coded && Object.prototype.hasOwnProperty.call(STEP_REASON_KEY, coded[2]))
    return t("ui.book_issue_step_0_1", t(STEP_KEY[coded[1]]), t(STEP_REASON_KEY[coded[2]]));
  return issue.trim() || t("ui.book_issue_unknown");
}

export interface BookCardInput {
  pipelineStage?: unknown;
  bookRole?: unknown;
  pipelineIssue?: unknown;
}
export interface BookCardView {
  stage: PipelineStage | "pending";
  stageText: string;
  roleText?: string;
  /** Preface / chapter n / section, from the book structure; replaces the role chip when the card has a place. */
  placeText?: string;
  issueText?: string;
  /** The chapter text was changed by hand after the program wrote it: the pill says so instead of a passed wording. */
  edited?: boolean;
  /** Book accepted (done): the stage pill of a needs-review card is not drawn. */
  hideStage?: boolean;
  /** Screen prefix of the summary (never written to the note); none while the card has no plan yet. */
  summaryPrefix?: string;
}

/**
 * `accepted`: the book's phase is done; the proof marks (needs-review pill, issue line) are hidden, the data is untouched. `resolved`: the
 * reader ticked this chapter's box for the attention it has now; its marks go the same way. `edited`: the chapter is in the run's
 * `hand-edited` state. `place`: the card's place in the book (the caller reads it from the map's tree).
 */
export function bookCardView(
  note: BookCardInput,
  options: {
    accepted?: boolean;
    resolved?: boolean;
    edited?: boolean;
    place?: { kind: "preface" | "chapter" | "section"; chapter?: number };
  } = {}
): BookCardView {
  const accepted = options.accepted === true || options.resolved === true;
  const stage = readPipelineStage(note.pipelineStage) ?? "pending";
  const role = readBookRole(note.bookRole);
  const issue = typeof note.pipelineIssue === "string" && note.pipelineIssue ? note.pipelineIssue : undefined;
  return {
    stage,
    stageText: t(STAGE_KEY[stage]),
    ...(options.place ? { placeText: placeLabel(options.place) } : {}),
    ...(!accepted && options.edited ? { edited: true } : {}),
    ...(accepted && stage === "needs-review" ? { hideStage: true } : {}),
    ...(role ? { roleText: t(ROLE_KEY[role]) } : {}),
    ...(!accepted && stage === "needs-review" && issue
      ? { issueText: t("ui.book_issue_0", bookIssueText(issue)) }
      : {}),
    ...(stage === "pending"
      ? {}
      : { summaryPrefix: t(stage === "planned" ? "ui.book_summary_plan" : "ui.book_summary_done") })
  };
}

function placeLabel(place: { kind: "preface" | "chapter" | "section"; chapter?: number }): string {
  return place.kind === "preface"
    ? t("ui.book_place_preface")
    : place.kind === "chapter"
      ? t("ui.book_place_chapter_0", place.chapter ?? 0)
      : t("ui.book_place_section");
}

const WORKING_KEY: Record<WorkStep, TranslationKey> = {
  plan: "ui.book_stage_planning",
  write: "ui.book_stage_writing",
  images: "ui.book_stage_images",
  proof: "ui.book_stage_proof"
};
/**
 * The small labels beside the existing status chip: the pipeline state (dot plus word, like `.vam-status`) and the role.
 * While a step works on this card (`BookView.working`), `writing` replaces the state with what it does and the elapsed clock.
 */
export function renderBookCardLabels(
  header: HTMLElement,
  view: BookCardView,
  writing?: { track: (element: HTMLElement) => void; step?: WorkStep; rerun?: boolean }
): void {
  if (writing) {
    const step = writing.step ?? "write";
    const chip = header.createSpan({ cls: "vam-status vam-status-running vam-book-state is-writing" });
    chip.addClass(`is-${step}`);
    // A rerun just says "working" (no clock); the step it is in stays in the tooltip.
    if (writing.rerun) {
      chip.addClass("is-rerun");
      chip.setAttr("title", t(WORKING_KEY[step]));
      chip.createSpan({ text: t("ui.book_rerun_tag") });
    } else {
      chip.createSpan({ text: t(WORKING_KEY[step]) });
      const elapsed = chip.createSpan({ cls: "vam-book-elapsed" });
      elapsed.setAttr("aria-hidden", "true");
      writing.track(elapsed);
    }
  } else if (!view.hideStage)
    header.createSpan({ cls: `vam-status vam-book-state is-${view.stage}`, text: view.stageText });
  if (view.edited) header.createSpan({ cls: "vam-status vam-book-state is-edited", text: t("ui.book_stale_proof") });
  const label = view.placeText ?? view.roleText;
  if (label) header.createSpan({ cls: "vam-book-role", text: label });
}

/** The run waits at the gate for the owner (not driving): the only state in which a chat "continue" confirms the plan. */
export function isBookGateWaiting(view: Pick<BookView, "data" | "busy">): boolean {
  return view.data?.phase === "gate" && view.data.status !== "stopped" && !view.busy;
}

/**
 * Why a card's right-click "rerun this card" cannot be used now ("ok" when it can). Order matters: a rerun in progress is named first (this
 * card or another), then the whole book running, then this card busy with something else, then another owner operation, then a chat holding the map.
 */
export type BookRerunMenuReason = "ok" | "this" | "other" | "running" | "blocked";
export function bookRerunMenuReason(
  view: Pick<BookView, "running" | "busy" | "working">,
  nodeId: string,
  blocked: boolean
): BookRerunMenuReason {
  const rerun = Object.entries(view.working).find(([, w]) => w.rerun);
  if (rerun) return rerun[0] === nodeId ? "this" : "other";
  if (view.running) return "running";
  if (view.working[nodeId]) return "this";
  if (view.busy) return "other";
  return blocked ? "blocked" : "ok";
}
