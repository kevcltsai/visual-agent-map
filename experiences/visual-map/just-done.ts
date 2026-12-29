import { Modal, type App } from "obsidian";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { contentHash } from "../../core/content-hash";
import type { MapDocument, MapNode } from "../../map-model";
import type { Note } from "../../repository";
import type { SkipReason } from "./research-report";
import type { Action } from "./session/map-session";
import type { NoteWriteRecord } from "./note-write-record";
import { paintGlow } from "./card-depth";

/** What a research left for the user to look at. "cross": the cards of the run were not all compared with each other; "not-started": no card was
 * started and nothing said why; these two name no card. "kept": the rewrite left old numbers or links out, and the program put them back at the end
 * of the note. "no-web", "no-picture": what the text on the card was not made from. */
export type LeftKind =
  | "draft"
  | "unsure"
  | "kept"
  | "failed"
  | "cross"
  | "no-web"
  | "no-picture"
  | "locked"
  | "busy"
  | "vague"
  | "nothing"
  | "changed"
  | "not-started";
export interface LeftItem {
  kind: LeftKind;
  /** The card; "" for "cross" and "not-started". */
  id: string;
  /** "unsure": the note as it was. */
  backup?: string;
  /** "unsure" of the text inside the card, not of its summary. */
  detail?: true;
  /** "failed": why. */
  why?: string;
  /** "kept": how many numbers and links. */
  count?: number;
  /** "no-picture": the text the card had before; with that one back on it (an undo) nothing is told. */
  before?: string;
}
/** The window a draft is taken in: its open map, the record its undo step goes to, and the view itself. */
export interface DraftPlace {
  map: MapDocument | null;
  noteRecord: NoteWriteRecord;
  origin: object;
}
/**
 * A finished AI text that was not written, because the user had changed the card meanwhile: it waits for the user to take it or not. Until
 * Obsidian is closed.
 */
export interface AiDraft {
  /** The card it is for; the cards it merges. */
  ids: readonly string[];
  title: string;
  /** Why it was not written and what taking it does. */
  about: string;
  text: string;
  /** Writes it over what is there now, as one undo step; the words to say when it could not. */
  use(place: DraftPlace): Promise<string | undefined>;
}
/** What a press that saves something from the chat came to: the card or the note it made, or which of the two was not made, and why. */
export type Saved = { id: string } | { path: string } | { failed: "card" | "chat"; why: string };
/** The words of a card, as one short value. */
export const textMark = ({ summary, detail }: Pick<Note, "summary" | "detail">): string =>
  contentHash(`${summary.trim()}\n${detail.trim()}`);
/** For reference only, in the grey 「N 張換了新內容」: the earlier text is still there. They stay told until the user puts them away. */
const EARLIER: ReadonlySet<LeftKind> = new Set(["unsure", "kept"]);
export const isEarlier = ({ kind }: LeftItem): boolean => EARLIER.has(kind);
/**
 * What a research says of the text it wrote: true until the card gets another one, whatever else a later run says of the card. A map with
 * a picture book, where the rest of the row is hidden, still tells these.
 */
export const ABOUT_TEXT: ReadonlySet<LeftKind> = new Set(["kept", "no-web", "no-picture"]);
/** One row of a kind per card: what is said of its text beside what a run says of the card itself. */
const slotOfKind = (kind: LeftKind): string => (ABOUT_TEXT.has(kind) || kind === "unsure" ? kind : "run");
/** The cards of a research that have not come out yet, and how it writes them. */
export interface ResearchRest {
  depth: "full" | "quick";
  ids: string[];
}
interface MapState {
  /** The cards the last research wrote and nobody opened yet. */
  done: Set<string>;
  left: LeftItem[];
  /** Kept while a research runs, so one that Obsidian or the map was closed on can be finished later. */
  rest: ResearchRest | null;
  /** Cards whose last research was a quick one that has not come out. */
  quick: Set<string>;
  /** Failed cards the user wants to hear nothing more about. The card itself still says that it failed. */
  quiet: Set<string>;
}

const KINDS: readonly LeftKind[] = [
  "draft",
  "unsure",
  "kept",
  "not-started",
  "failed",
  "cross",
  "no-web",
  "no-picture",
  "locked",
  "busy",
  "vague",
  "nothing",
  "changed"
];
const TOLD_SKIPS: ReadonlySet<string> = new Set(["locked", "vague", "nothing", "changed"]);
const slotOf = (mapId: string): string => `vam-just-done:${mapId}`;

function readState(value: unknown, stillKept: (backup: string) => boolean): MapState {
  const saved = (value ?? {}) as {
    done?: unknown;
    left?: unknown;
    rest?: Partial<ResearchRest> | null;
    quick?: unknown;
    quiet?: unknown;
  };
  const idsIn = (list: unknown): string[] =>
    Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : [];
  const left = Array.isArray(saved.left)
    ? (saved.left as Array<Partial<LeftItem> | null>).flatMap(item =>
        // That a text was replaced is told for its earlier version, which goes when Obsidian is closed.
        item &&
        KINDS.includes(item.kind as LeftKind) &&
        typeof item.id === "string" &&
        (item.kind !== "unsure" || (typeof item.backup === "string" && stillKept(item.backup)))
          ? [
              {
                kind: item.kind!,
                id: item.id,
                ...(typeof item.backup === "string" ? { backup: item.backup } : {}),
                ...(typeof item.why === "string" ? { why: item.why } : {}),
                ...(item.detail === true ? { detail: true as const } : {}),
                ...(typeof item.count === "number" ? { count: item.count } : {}),
                ...(typeof item.before === "string" ? { before: item.before } : {})
              }
            ]
          : []
      )
    : [];
  const ids = Array.isArray(saved.rest?.ids) ? saved.rest.ids.filter(id => typeof id === "string") : [];
  const depth = saved.rest?.depth === "quick" ? "quick" : "full";
  return {
    done: new Set(idsIn(saved.done)),
    left,
    rest: ids.length ? { depth, ids } : null,
    quick: new Set(idsIn(saved.quick)),
    quiet: new Set(idsIn(saved.quiet))
  };
}

interface DeviceStorage {
  loadLocalStorage?(key: string): unknown;
  saveLocalStorage?(key: string, data: unknown): void;
}

/**
 * The cards a research has just written, marked on the card itself until it is opened, and what the run left for the user. Kept by map
 * on this device, so both are still there after Obsidian was closed. One for the plugin: every tab of a map shows the same.
 */
export class JustDone {
  private readonly states = new Map<string, MapState>();
  private readonly backups = new Map<string, string>();
  /** The undo step of the last merge or integration of a map, while its card is still marked. */
  private readonly steps = new Map<string, Action>();
  /** The cards each undo step of a research wrote; `marked`: those that were still marked when the step was undone. */
  private readonly writes = new WeakMap<object, { ids: readonly string[]; marked: string[] }>();
  /** The last thing saved from the chat of a map, until the user has seen it. Not kept on the device: what was saved is. */
  private readonly saves = new Map<string, Saved>();
  /** The AI texts that wait for the user, by map. */
  private readonly drafts = new Map<string, AiDraft[]>();
  constructor(private readonly plugin: VisualAgentMapPlugin) {}

  private state(mapId: string): MapState {
    let state = this.states.get(mapId);
    if (!state) {
      let saved: unknown = null;
      try {
        saved = (this.plugin.app as DeviceStorage | undefined)?.loadLocalStorage?.(slotOf(mapId));
      } catch {
        // Nothing kept on this device.
      }
      this.states.set(
        mapId,
        (state = readState(saved, backup => backup.startsWith(`${this.plugin.noteBackups?.now}/`)))
      );
    }
    return state;
  }
  private closing = false;
  /** Obsidian or VAM closes: what the runs report while they are cut off is not kept, so their open cards stay to be finished. */
  close(): void {
    this.closing = true;
  }
  private changed(mapId: string): void {
    if (this.closing) return;
    const { done, left, rest, quick, quiet } = this.state(mapId);
    try {
      (this.plugin.app as DeviceStorage | undefined)?.saveLocalStorage?.(
        slotOf(mapId),
        done.size || left.length || rest || quick.size || quiet.size
          ? {
              done: [...done],
              left,
              ...(rest ? { rest } : {}),
              ...(quick.size ? { quick: [...quick] } : {}),
              ...(quiet.size ? { quiet: [...quiet] } : {})
            }
          : null
      );
    } catch {
      // Not kept on this device: the marks last until Obsidian is closed.
    }
    this.repaint(mapId);
  }
  private repaint(mapId: string): void {
    for (const view of this.plugin.views?.() ?? []) view.researchPaint?.followDone(mapId);
  }
  private keep(mapId: string, item: LeftItem): void {
    const state = this.state(mapId);
    // What is said of a text is known before its card is through (its proofread is still to come).
    if (item.id && !isEarlier(item) && !ABOUT_TEXT.has(item.kind)) this.cameOut(state, item.id);
    if (item.kind === "failed") state.quiet.delete(item.id);
    const same = (other: LeftItem): boolean =>
      other.id === item.id && (item.id ? slotOfKind(other.kind) === slotOfKind(item.kind) : other.kind === item.kind);
    state.left = [...state.left.filter(other => !same(other)), item];
    this.changed(mapId);
  }

  /**
   * A new research starts: the last one's marks go. A summary of the user's that was replaced stays told until it is looked at.
   * `rest`: the cards it is to write, where the user can go on with it later; `all`: the cards of any research.
   */
  begin(mapId: string, rest?: ResearchRest, all = rest): void {
    const state = this.state(mapId);
    state.done.clear();
    this.steps.delete(mapId);
    // What is said of the text is still so until the card really gets another one (a run may be stopped before it reaches the card).
    state.left = state.left.filter(item => item.kind === "unsure" || ABOUT_TEXT.has(item.kind));
    state.rest = rest?.ids.length ? { depth: rest.depth, ids: [...rest.ids] } : null;
    for (const id of all?.ids ?? []) {
      if (all!.depth === "quick") state.quick.add(id);
      else state.quick.delete(id);
    }
    this.changed(mapId);
  }
  /** The last research of this card was a quick one that did not come out: 「再研究」 makes a quick one again. */
  wasQuick(mapId: string, id: string): boolean {
    return this.state(mapId).quick.has(id);
  }
  /** A full research of this card started somewhere that keeps no list of its cards (the card's own chat). */
  startedFull(mapId: string, id: string): void {
    if (this.state(mapId).quick.delete(id)) this.changed(mapId);
  }
  /** This card came out: it is no longer one to finish. */
  private cameOut(state: MapState, id: string): void {
    if (!state.rest?.ids.includes(id)) return;
    const ids = state.rest.ids.filter(other => other !== id);
    state.rest = ids.length ? { ...state.rest, ids } : null;
  }
  /** The research ended, was stopped by the user, or its open cards are not wanted any more. */
  dropRest(mapId: string): void {
    const state = this.state(mapId);
    if (!state.rest) return;
    state.rest = null;
    this.changed(mapId);
  }
  /** The cards of the last research that never came out, those still on the map. */
  restOf(mapId: string, nodes: readonly MapNode[]): ResearchRest | null {
    const { rest } = this.state(mapId);
    const ids = rest?.ids.filter(id => nodes.some(node => node.id === id)) ?? [];
    return rest && ids.length ? { depth: rest.depth, ids } : null;
  }
  /** `step`: the undo step of the write. */
  written(mapId: string, id: string, step?: object, undone = false): void {
    if (step) this.writes.set(step, { ids: [id], marked: undone ? [id] : [] });
    const state = this.state(mapId);
    this.cameOut(state, id);
    state.quick.delete(id);
    if (!undone) state.done.add(id);
    // What this very run found out about the card it wrote stays; it was told before the card came out.
    state.left = state.left.filter(item => item.id !== id || item.kind === "unsure" || ABOUT_TEXT.has(item.kind));
    this.changed(mapId);
  }
  /** A research with the web on wrote this card. `found` false: nothing came from the web, the text is what the AI knew already. */
  searched(mapId: string, id: string, found: boolean): void {
    this.tell(mapId, id, "no-web", !found);
  }
  /** A research wrote this card. `looked` false: the card belongs to a picture, and only the words about the picture were read. */
  lookedAt(mapId: string, id: string, looked: boolean, before: Pick<Note, "summary" | "detail">): void {
    this.tell(mapId, id, "no-picture", !looked, { before: textMark(before) });
  }
  /**
   * A rewrite left `count` old numbers and links out; they stand quoted in the note, and are told as long as they do. A later text without
   * them takes nothing away here: its undo brings them back.
   */
  putBack(mapId: string, id: string, count: number): void {
    if (count > 0) this.keep(mapId, { kind: "kept", id, count });
  }
  private tell(mapId: string, id: string, kind: LeftKind, holds: boolean, more?: Pick<LeftItem, "before">): void {
    if (holds) return this.keep(mapId, { kind, id, ...more });
    const state = this.state(mapId);
    if (!state.left.some(item => item.id === id && item.kind === kind)) return;
    state.left = state.left.filter(item => item.id !== id || item.kind !== kind);
    this.changed(mapId);
  }
  /** `step` takes back what a research wrote to all these cards. */
  wroteAll(step: object, ids: readonly string[]): void {
    this.writes.set(step, { ids, marked: [] });
  }
  /** A merge or an integration wrote this card: only it is marked now, and `step` takes it back. */
  made(mapId: string, id: string, step: Action | undefined): void {
    const { done } = this.state(mapId);
    done.clear();
    done.add(id);
    this.tell(mapId, id, "no-picture", false);
    if (step) this.steps.set(mapId, step);
    else this.steps.delete(mapId);
    this.changed(mapId);
  }
  /** `step` was taken back: what it made is no longer marked. */
  undone(mapId: string, step: object): void {
    if (this.steps.get(mapId) === step) this.seeAll(mapId);
    const write = this.writes.get(step);
    if (!write) return;
    const { done } = this.state(mapId);
    write.marked = write.ids.filter(id => done.delete(id));
    if (write.marked.length) this.changed(mapId);
  }
  /** `step` was done again: the cards it wrote are marked again when they were. */
  redone(mapId: string, step: object): void {
    const write = this.writes.get(step);
    if (!write?.marked.length) return;
    for (const id of write.marked) this.state(mapId).done.add(id);
    this.changed(mapId);
  }
  stepOf(mapId: string): Action | undefined {
    return this.steps.get(mapId);
  }
  /** The newest draft of a card (of the same cards, for a merge) takes the place of the one before. */
  keepDraft(mapId: string, draft: AiDraft): void {
    const same = (other: AiDraft): boolean => [...other.ids].sort().join("\n") === [...draft.ids].sort().join("\n");
    this.drafts.set(mapId, [...(this.drafts.get(mapId) ?? []).filter(other => !same(other)), draft]);
    const state = this.state(mapId);
    for (const id of draft.ids) this.cameOut(state, id);
    this.changed(mapId);
  }
  /** The drafts with a card on the map, each under the first of its cards that is there. */
  draftsOn(mapId: string, nodes: readonly MapNode[]): Map<string, AiDraft> {
    const known = new Set(nodes.map(node => node.id));
    const found = new Map<string, AiDraft>();
    for (const draft of this.drafts.get(mapId) ?? []) {
      const id = draft.ids.find(item => known.has(item) && !found.has(item));
      if (id) found.set(id, draft);
    }
    return found;
  }
  /** `draft`: taken, or not wanted; absent: none of them is. */
  dropDraft(mapId: string, draft?: AiDraft): void {
    const kept = draft ? (this.drafts.get(mapId) ?? []).filter(other => other !== draft) : [];
    if (kept.length) this.drafts.set(mapId, kept);
    else if (!this.drafts.delete(mapId)) return;
    this.repaint(mapId);
  }
  failed(mapId: string, id: string, why = ""): void {
    // Its answer waits as a draft: that is what there is to look at.
    if (this.drafts.get(mapId)?.some(draft => draft.ids.length === 1 && draft.ids[0] === id)) return;
    this.keep(mapId, { kind: "failed", id, ...(why ? { why } : {}) });
  }
  /** A card the run left alone. Only the reasons the user can do something about are kept. */
  skipped(mapId: string, id: string, reason: SkipReason): void {
    if (TOLD_SKIPS.has(reason)) this.keep(mapId, { kind: reason as LeftKind, id });
  }
  /** The research started no card: the cards that held it back, each with its reason, or that nothing began. */
  notStarted(mapId: string, reasons: ReadonlyMap<string, SkipReason>): void {
    let told = false;
    for (const [id, reason] of reasons) {
      if (reason !== "busy" && !TOLD_SKIPS.has(reason)) continue;
      this.keep(mapId, { kind: reason as LeftKind, id });
      told = true;
    }
    if (!told) this.keep(mapId, { kind: "not-started", id: "" });
  }
  /** Nothing to tell about this card after all. */
  forget(mapId: string, id: string): void {
    const state = this.state(mapId);
    state.left = state.left.filter(item => item.id !== id || isEarlier(item));
    this.changed(mapId);
  }
  crossLeft(mapId: string): void {
    this.keep(mapId, { kind: "cross", id: "" });
  }
  /** Where the note file was saved before its text was replaced. */
  backedUp(path: string, backup: string): void {
    this.backups.set(path, backup);
  }
  /** A summary nobody knows the writer of was replaced. */
  unsure(mapId: string, id: string, path: string): void {
    const backup = this.backups.get(path);
    this.keep(mapId, { kind: "unsure", id, ...(backup ? { backup } : {}) });
  }
  /** An integration replaced text the AI had not written alone; the note file was saved first. */
  textReplaced(mapId: string, id: string, path: string): void {
    const backup = this.backups.get(path);
    this.keep(mapId, { kind: "unsure", id, detail: true, ...(backup ? { backup } : {}) });
  }

  /** A press saved something as a card or a note, or could not; null: seen, or pressed again. The newest one takes the place of the one before. */
  tellSaved(mapId: string, saved: Saved | null): void {
    if (saved) this.saves.set(mapId, saved);
    else if (!this.saves.delete(mapId)) return;
    this.repaint(mapId);
  }
  savedOn(mapId: string): Saved | undefined {
    return this.saves.get(mapId);
  }
  /** The user opened this card. */
  see(mapId: string, id: string): void {
    const saved = this.saves.get(mapId);
    if (saved && "id" in saved && saved.id === id) this.tellSaved(mapId, null);
    if (this.state(mapId).done.delete(id)) this.changed(mapId);
  }
  seeAll(mapId: string): void {
    this.state(mapId).done.clear();
    this.steps.delete(mapId);
    this.changed(mapId);
  }
  /**
   * The list was looked at, or only this card of it ("": the line that names no card); `only`: the list showed nothing but these kinds. The replaced texts have their own label and list, which stay until the user puts
   * them away.
   */
  sawList(mapId: string, id?: string, only?: ReadonlySet<LeftKind>): void {
    const state = this.state(mapId);
    state.left = state.left.filter(
      item => isEarlier(item) || (id !== undefined && item.id !== id) || (!!only && !only.has(item.kind))
    );
    this.changed(mapId);
  }
  /** 「清掉這些提醒」 for all replaced texts at once: the earlier versions stay, and the card's menu opens them. */
  dropReplaced(mapId: string, only?: ReadonlySet<LeftKind>): void {
    const state = this.state(mapId);
    state.left = state.left.filter(item => !isEarlier(item) || (!!only && !only.has(item.kind)));
    this.changed(mapId);
  }
  /** 「清掉這些提醒」 for what is left of a research. `failed`: the cards that say they failed; they are told again when they fail again. */
  dropLeft(mapId: string, failed: readonly string[]): void {
    const state = this.state(mapId);
    state.left = state.left.filter(isEarlier);
    for (const id of failed) state.quiet.add(id);
    this.changed(mapId);
  }
  /** These cards run or no longer say they failed: the next failure is a new one. */
  failedNoMore(mapId: string, ids: readonly string[]): void {
    const { quiet } = this.state(mapId);
    // Not a repaint: this is called while the header is drawn, and what it shows does not change by it.
    for (const id of ids) quiet.delete(id);
  }
  quietOf(mapId: string): ReadonlySet<string> {
    return this.state(mapId).quiet;
  }
  sawUnsure(mapId: string, id: string): void {
    const state = this.state(mapId);
    state.left = state.left.filter(item => item.kind !== "unsure" || item.id !== id);
    this.changed(mapId);
  }

  /** The unopened cards that are still on the map and still hold what was written (an undo takes the text back, and the mark with it). */
  cards(mapId: string, nodes: readonly MapNode[], notes: ReadonlyMap<string, Note>): string[] {
    const { done } = this.state(mapId);
    if (!done.size) return [];
    // A chapter of a book stays an "idea" also once it is written: its rewrite takes its own mark away when it is undone.
    const empty = (note?: Note): boolean => note?.status === "idea" && !note.pipelineStage;
    return nodes
      .filter(({ id }) => done.has(id) && !empty(notes.get(id)) && notes.get(id)?.status !== "error")
      .map(({ id }) => id);
  }
  /** What is left on this map, a replaced summary first. A card whose note says it failed is in it until it is researched. */
  left(mapId: string, nodes: readonly MapNode[], failedNow: readonly LeftItem[]): LeftItem[] {
    const known = new Set(nodes.map(node => node.id));
    const kept = this.state(mapId).left.filter(item => !item.id || known.has(item.id));
    const told = new Set(kept.filter(item => item.kind === "failed").map(item => item.id));
    const { quiet } = this.state(mapId);
    return [...kept, ...failedNow.filter(item => !told.has(item.id) && !quiet.has(item.id))].sort(
      (a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind)
    );
  }
  /** Marks the drawn cards. A card inside a folded branch is marked on the nearest card above it that is drawn. */
  paint(
    mapId: string,
    nodes: readonly MapNode[],
    notes: ReadonlyMap<string, Note>,
    drawn: ReadonlyMap<string, HTMLElement>
  ): void {
    const parents = new Map(nodes.map(node => [node.id, node.parentId]));
    const marked = new Set<string>();
    for (const id of this.cards(mapId, nodes, notes)) {
      let at: string | null | undefined = id;
      while (at && !drawn.has(at)) at = parents.get(at);
      if (at) marked.add(at);
    }
    for (const [id, card] of drawn) {
      card.querySelector(":scope > .vam-done-glow")?.remove();
      if (marked.has(id)) paintGlow(card);
      card.toggleClass("is-just-done", marked.has(id));
    }
  }
}

const STORES = new WeakMap<VisualAgentMapPlugin, JustDone>();
export function justDoneOf(plugin: VisualAgentMapPlugin): JustDone {
  let store = STORES.get(plugin);
  if (!store) STORES.set(plugin, (store = new JustDone(plugin)));
  return store;
}

const WHY = {
  draft: "ui.run_left_draft",
  unsure: "ui.run_left_unsure",
  locked: "ui.run_left_locked",
  vague: "ui.run_left_vague",
  nothing: "ui.run_left_nothing",
  changed: "ui.run_left_changed",
  busy: "ui.run_left_busy",
  cross: "ui.run_left_cross",
  "no-web": "ui.research_web_none",
  "no-picture": "ui.research_no_image_done",
  kept: "ui.note_style_restored_0",
  "not-started": "ui.run_left_not_started"
} as const;

export interface RunLeftActions {
  titleOf(id: string): string;
  /** Goes to the card on the map. */
  show(id: string): void;
  openBackup(path: string): void;
  /** Shows the draft that waits for this card. */
  openDraft(id: string): void;
  sawUnsure(id: string): void;
  /** Opens the window that researches this one card again. */
  again(id: string): void;
  /** Opens the report window with this failure. Absent: there is nowhere to send it to. */
  report?: (why: string) => void;
  /** Opens 全部研究's window with these cards ticked: quick or full, with what each takes. Nothing runs before the user starts it there. */
  lookUp(ids: readonly string[]): void;
  /** Opens the choice of trees for 全部校對; null where it is not offered. */
  proofread: (() => void) | null;
  /** Adds the ways to try the failed cards again. */
  retry(parent: HTMLElement, close: () => void): void;
  /**
   * The list was closed. `went`: by a press on this card's name, to look at it; the others are still to be looked at. Not called when
   * 「再研究」 closed it: that opens a window the user may cancel, and a research that starts clears the list itself.
   */
  seen(went?: string): void;
  /** 「清掉這些提醒」: everything in the list goes at once, the drafts as well. */
  quiet(): void;
}

/** How many to look at: a card told for two reasons is still one card; a line that names no card counts by itself. */
export const cardsIn = (items: readonly LeftItem[]): number => new Set(items.map(item => item.id || item.kind)).size;

/** 「N 件要看」: each card a research left something on, why, and what to do. Or, with only replaced texts, 「N 張換了新內容」: for reference. */
export class RunLeftModal extends Modal {
  private went?: string;
  private kept = false;
  constructor(
    app: App,
    private readonly items: readonly LeftItem[],
    private readonly actions: RunLeftActions
  ) {
    super(app);
  }
  onOpen(): void {
    const replaced = this.items.every(isEarlier);
    this.titleEl.setText(t(replaced ? "ui.run_replaced_0" : "ui.run_left_0", cardsIn(this.items)));
    this.modalEl.addClass("vam-trust-modal");
    const list = this.contentEl.createDiv("vam-trust-left vam-run-left");
    for (const item of this.items) {
      const alike = ABOUT_TEXT.has(item.kind) ? this.items.filter(({ kind }) => kind === item.kind) : [item];
      const count = alike.reduce((sum, one) => sum + (one.count ?? 0), 0);
      if (alike.length > 1) {
        // The same reason and the same next step for each of them: said once above their names, with one button for all.
        if (item !== alike[0]) continue;
        const group = list.createDiv("vam-trust-left-row");
        group.createDiv({ text: t(WHY[item.kind as keyof typeof WHY], count) });
        this.next(group, item);
        for (const { id } of alike) this.card(group, id);
        continue;
      }
      const row = list.createDiv("vam-trust-left-row");
      if (item.id) this.card(row, item.id);
      if (item.why) row.createDiv({ text: item.why });
      if (item.kind !== "failed")
        row.createDiv({
          text: t(
            item.detail
              ? "ui.run_left_text_kept"
              : item.kind === "unsure" && item.backup
                ? "ui.run_left_unsure_kept"
                : WHY[item.kind],
            count
          )
        });
      this.next(row, item);
    }
    const failed = this.items.some(item => item.kind === "failed");
    const drafts = this.items.some(item => item.kind === "draft");
    // The other rows go when the list is closed; these stay, so the list itself has the way to put them all away.
    if (!failed && !drafts && !replaced) return;
    const foot = this.contentEl.createDiv("vam-trust-actions vam-run-left-foot");
    if (failed) this.actions.retry(foot.createDiv("vam-run-left-retry"), () => this.leave());
    foot
      .createEl("button", {
        text: t(drafts ? "ui.run_left_quiet_drafts" : "ui.run_left_quiet"),
        attr: { type: "button" }
      })
      .addEventListener("click", () => {
        this.close();
        this.actions.quiet();
      });
  }
  /** The card's name; a press goes to it on the map. */
  private card(row: HTMLElement, id: string): void {
    row
      .createEl("button", {
        cls: "vam-run-left-card",
        text: this.actions.titleOf(id),
        attr: { type: "button", dir: "auto" }
      })
      .addEventListener("click", () => {
        this.went = id;
        this.close();
        this.actions.show(id);
      });
  }
  /** The row's next step, as a button: it opens the window or the note it names. Only a quick research starts at once, as from the card's menu. */
  private next(row: HTMLElement, { kind, id, why, backup }: LeftItem): void {
    const { proofread, report } = this.actions;
    const button = (text: string, run: () => void, went?: string): void =>
      row.createEl("button", { text, attr: { type: "button" } }).addEventListener("click", () => {
        this.went = went;
        this.close();
        run();
      });
    const again = (run: () => void): void =>
      row
        .createEl("button", { text: t("ui.run_left_again"), attr: { type: "button" } })
        .addEventListener("click", () => {
          this.leave();
          run();
        });
    if (kind === "draft")
      row
        .createEl("button", { text: t("ui.merge_view_draft"), attr: { type: "button" } })
        .addEventListener("click", () => {
          this.leave();
          this.actions.openDraft(id);
        });
    if (kind === "failed" || kind === "changed") again(() => this.actions.again(id));
    // Over the list, which stays: the other cards in it are still to be looked at.
    if (kind === "failed" && report)
      row
        .createEl("button", { text: t("ui.feedback_report_this"), attr: { type: "button" } })
        .addEventListener("click", () => report(why ?? ""));
    if (kind === "no-web")
      again(() => this.actions.lookUp(this.items.filter(item => item.kind === kind).map(item => item.id)));
    if (kind === "cross" && proofread) button(t("ui.tree_proof_all"), () => proofread(), "");
    if (backup)
      button(t("ui.run_left_backup"), () => {
        this.actions.sawUnsure(id);
        this.actions.openBackup(backup);
      });
  }
  /** Closes the list for a window the user may still cancel: nothing of it is put away. */
  private leave(): void {
    this.kept = true;
    this.close();
  }
  onClose(): void {
    this.contentEl.empty();
    if (!this.kept) this.actions.seen(this.went);
  }
}
