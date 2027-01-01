import { Notice, TFile, type EventRef } from "obsidian";
import { chooseContentLanguage } from "../../core/content-language";
import { cardDepth } from "../../core/card-depth";
import { noWebSource } from "../../core/card-trust";
import { isOpen } from "../../core/note-check";
import { shownCompared } from "../../core/research-checked";
import { isPlaceholder } from "../../core/note-placeholder";
import { t, type TranslationKey } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import type { MapNode } from "../../map-model";
import { backgroundResultNotice, runningNotice, type RunningNotice } from "../../ui/background-run";
import { CARD_ACTION_REASONS, type CardActionHost } from "./card-actions";
import type { CardRuns } from "./card-runs";
import { withNoteFile } from "./map-copy/map-copies";
import { CheckManyModal } from "./note-check-many-modal";
import { NoteCheckBatches, type CheckBatch } from "./note-check-batch";
import { NoteCheckModal, type ManyCards, type ManyChecked } from "./note-check-modal";
import { plainNotesOf, plainUndo } from "./note-check-plain";
import { NoteChecks, type CheckedCard, type NoteCheck } from "./note-check-run";
import type { CheckPick } from "../../core/note-check-pick";
import { errorNotice } from "./note-style-picker";
import type { HistoryTravel } from "./history-travel";
import type { ChatView } from "./chat-view";
import type { ChatSourceCheck } from "./map-chat-types";
import type { ResearchPaint } from "./research-paint";
import type { RunClock } from "./cards-progress";
import type { ResearchStageClock } from "./research-stage-clock";
import { showRunTime } from "./run-line";
import { squeezed } from "../../core/steps/research-proof/outcome";
import type { MapQueue } from "./map-queue";
import type { NoteWriteRecord } from "./note-write-record";
import type { RunAvailability } from "./run-availability";
import type { Action, MapSession } from "./session/map-session";
import type { UiParts } from "./ui-parts";
import type { VisualAgentMapView } from "./view";

/** How many sentences wait for the user: a mistake that stands in three places is one. */
export const openIn = (check: NoteCheck): number => check.items.filter(isOpen).length;

const REASONS: Partial<Record<NonNullable<NoteCheck["why"]>, TranslationKey>> = {
  stopped: "ui.note_check_why_stopped",
  timeout: "ui.note_check_why_timeout",
  budget: "ui.note_check_why_budget",
  too_long: "ui.note_check_why_too_long"
};
const whyWords = ({ card, gone, why }: NoteCheck): string =>
  t(
    gone
      ? card.plain
        ? "ui.note_check_why_gone_note"
        : "ui.note_check_why_gone"
      : ((why && REASONS[why]) ?? "ui.note_check_why_failed")
  );
/** What became of a check, in one sentence. */
export function checkWords(check: NoteCheck): string {
  if (check.running) return t("ui.note_check_running");
  if (check.why || check.gone) {
    // Whoever pressed Stop knows why.
    if (check.why === "stopped" && !check.items.length) return t("ui.note_check_unfinished_none");
    const why = whyWords(check);
    return t(check.items.length ? "ui.note_check_unfinished_0" : "ui.note_check_unfinished_none_0", why);
  }
  const open = openIn(check);
  const left = check.left.length + check.items.filter(item => item.done === "edited").length;
  if (left) return t("ui.note_check_part_0_1", open, left);
  return open ? t("ui.note_check_done_0", open) : t("ui.note_check_done_clean");
}
/** Whether 「把剩下的做完」 has something to do. */
export const hasRest = (check: NoteCheck): boolean =>
  !check.running && !check.gone && (check.left.length > 0 || !!check.why);

/** The cards of a batch that are not through; one whose note is gone cannot be, and is named all the same. */
const openCards = ({ batches, checks }: CheckDesk, batch: CheckBatch): Set<CheckedCard> =>
  new Set([...batches.left(batch), ...batch.cards.filter(({ id }) => checks.of(id)?.gone)]);
/** Those of them this batch did not get to, or not to one sentence: a result such a card has is of an earlier time. */
const notBegun = ({ checks }: CheckDesk, batch: CheckBatch, left: ReadonlySet<CheckedCard>): Set<CheckedCard> =>
  new Set(
    [...left].filter(card => {
      const before = batch.ended.get(card.id)?.previous;
      return batch.waiting.includes(card) || (!!before && before === checks.result(card.id) && !hasRest(before));
    })
  );
/** What became of several cards checked with one press. */
export function batchWords(desk: CheckDesk, batch: CheckBatch): string {
  const { batches, checks } = desk;
  const count = batch.cards.length;
  if (batch.running) return t("ui.note_check_many_running_0_1", batches.done(batch), count);
  const missing = openCards(desk, batch);
  const later = notBegun(desk, batch, missing);
  const open = batch.cards.reduce((sum, card) => {
    const check = later.has(card) ? undefined : checks.result(card.id);
    return sum + (check ? openIn(check) : 0);
  }, 0);
  const left = missing.size;
  if (left) {
    // Whoever pressed Stop knows why.
    const why = batch.cards
      .map(({ id }) => checks.of(id))
      .find(check => check?.gone || (check?.why ?? "stopped") !== "stopped");
    if (why) return t("ui.note_check_many_part_why_0_1_2", left, open, whyWords(why));
    return t("ui.note_check_many_part_0_1", left, open);
  }
  return open ? t("ui.note_check_many_done_0_1", count, open) : t("ui.note_check_many_clean_0", count);
}
/** Whether something of a batch can be looked at. */
const hasItems = ({ checks }: CheckDesk, batch: CheckBatch): boolean =>
  batch.cards.some(({ id }) => !!checks.result(id)?.items.length);

const titleOf = (path: string): string => path.split("/").pop()!.replace(/\.md$/i, "");

/** A check or a batch, as a Notice tells of it while its map is on no screen. */
interface Told {
  key: string;
  /** The check or the batch itself: what it came to is told once. */
  of: object;
  mapId: string;
  title: string;
  words: string;
  clock: RunClock;
  running: boolean;
  seen: boolean;
  stop: () => void;
  see?: () => void;
}

/** The checks of one plugin, what an open map shows of them, and a Notice for a map that is not open. */
export class CheckDesk {
  readonly checks: NoteChecks;
  readonly batches: NoteCheckBatches;
  /** The Notice that stands for a check whose map is not open. */
  private readonly notices = new Map<string, RunningNotice>();
  constructor(private readonly plugin: VisualAgentMapPlugin) {
    this.checks = new NoteChecks({
      proof: () => plugin.topicRuns.proofPorts()!,
      repository: () => plugin.repo,
      plain: () => plainNotesOf(plugin),
      writer: () => plugin.topicRuns.noteWriter,
      busy: path => plugin.topicRuns.noteRuns.holds(path, "followUp"),
      model: () => plugin.currentModelChoice(),
      language: note => chooseContentLanguage(plugin.settings.language, `${note.summary}\n${note.detail}`, note.title),
      readRaw: async path => (await plugin.repo.readNoteSnapshot(path)).content,
      recordFailure: error => void plugin.recordFailure(t("ui.note_check"), error)
    });
    this.checks.watch(check => {
      this.listen();
      for (const view of plugin.views()) view.noteCheck?.moved(check);
      if (this.batches.holding(check.card.id)) this.told.add(check);
      else this.tell(this.toldOf(check));
    });
    this.batches = new NoteCheckBatches(
      this.checks,
      batch => {
        for (const view of plugin.views()) view.noteCheck?.movedBatch(batch);
        this.tell(this.toldOfBatch(batch));
      },
      hasRest
    );
  }
  /** An undo, or the user in the note: what is said of a check holds for the note as it is now. From the first check on. */
  private listen(): void {
    if (this.onNote) return;
    this.plugin.register(() => this.dispose());
    this.onNote = this.plugin.app.vault.on("modify", file => {
      const checks = this.checks.ofNote(file.path);
      if (!checks.length) return;
      for (const id of checks) this.touched.add(id);
      window.clearTimeout(this.waiting);
      this.waiting = window.setTimeout(() => {
        const ids = [...this.touched];
        this.touched.clear();
        for (const id of ids) void this.checks.follow(id);
      }, 400);
    });
    this.onTab = this.plugin.app.workspace.on("active-leaf-change", () => {
      window.clearTimeout(this.tabs);
      this.tabs = window.setTimeout(() => this.follow(), 100);
    });
    // A card finds its note by its map; a note that is no card is followed here.
    this.onRename = this.plugin.app.vault.on("rename", (file, old) => {
      for (const { card } of this.checks.allOf(old))
        if (card.plain) Object.assign(card, { path: file.path, title: titleOf(file.path) });
    });
  }
  private notes = 0;
  private onNote: EventRef | undefined;
  private onRename: EventRef | undefined;
  private onTab: EventRef | undefined;
  private tabs = 0;
  private readonly touched = new Set<string>();
  private waiting = 0;
  private viewOf(mapId: string): VisualAgentMapView | undefined {
    return this.plugin.views().find(view => !view.closed && view.map?.id === mapId && view.containerEl.isShown());
  }
  private toldOf(check: NoteCheck): Told {
    const { id, mapId, title, mapPath, plain } = check.card;
    const see = plain ? () => this.openPlain(id) : () => this.onItsMap(mapPath, view => view.noteCheck.open(id));
    return {
      key: id,
      of: check,
      mapId,
      title,
      words: checkWords(check),
      clock: check.clock,
      running: check.running,
      seen: check.seen,
      stop: () => this.checks.stop(id),
      ...(check.items.length ? { see } : {})
    };
  }
  private toldOfBatch(batch: CheckBatch): Told {
    const { mapId, mapPath, running, seen } = batch;
    const see = (): void => this.onItsMap(mapPath, view => view.noteCheck.openBatch());
    return {
      key: `batch:${mapId}`,
      of: batch,
      mapId,
      title: mapPath.split("/").at(-2) ?? mapPath,
      words: batchWords(this, batch),
      clock: batch.clock,
      running,
      seen,
      stop: () => this.batches.stop(mapId),
      ...(hasItems(this, batch) ? { see } : {})
    };
  }
  private onItsMap(path: string, then: (view: VisualAgentMapView) => void): void {
    this.plugin
      .openMapInNewTab(path)
      .then(view => view && then(view))
      .catch(error => errorNotice(error));
  }
  /** A check of a map that is on no screen, closed or behind the tab of a note: that it goes on, with Stop, and once what it came to. A map in sight says both itself. */
  private tell({ key, of, mapId, title, words, clock, running, seen, stop, see }: Told): void {
    const notice = this.notices.get(key);
    if (this.viewOf(mapId)) {
      notice?.hide();
      this.notices.delete(key);
      // Said there: closing the map later does not say it once more.
      if (!running) this.told.add(of);
      return;
    }
    if (running) {
      // It goes on where an earlier one ended: its end is told again.
      this.told.delete(of);
      if (notice) return notice.say(`${title}: ${words}`);
      const button = { label: t("ui.note_check_stop"), open: stop };
      this.notices.set(
        key,
        runningNotice(`${title}: ${words}`, button, line => showRunTime(line, clock))
      );
      return;
    }
    if (!notice && seen) return;
    notice?.hide();
    this.notices.delete(key);
    if (this.told.has(of)) return;
    this.told.add(of);
    backgroundResultNotice(`${title}: ${words}`, see && { label: t("ui.note_check_see"), open: see }, 15000);
  }
  private readonly told = new WeakSet<object>();
  /** A map was closed, opened, or went behind another tab: who tells of a running check may have changed. */
  follow(): void {
    for (const check of this.checks.running()) if (!this.batches.holding(check.card.id)) this.tell(this.toldOf(check));
    for (const batch of this.batches.all()) if (batch.running) this.tell(this.toldOfBatch(batch));
  }

  // ---- a note that is no card ---------------------------------------------------------------------------------------

  /** The last result of a note that is no card. */
  lastPlain(path: string): NoteCheck | undefined {
    const [id] = this.checks.ofNote(path).filter(each => this.checks.of(each)?.card.plain);
    return id === undefined ? undefined : this.checks.result(id);
  }
  /** Checks the picked sentences of a note that is no card. */
  startPlain(path: string, pick: CheckPick): void {
    const { plugin } = this;
    if (plugin.settings.webResearch === false) return void new Notice(t("ui.research_needs_web"));
    const known = this.checks.allOf(path).find(check => check.card.plain)?.card;
    const card: CheckedCard = known ?? {
      // Not its path: another note may have that later.
      id: `note:${++this.notes}`,
      path,
      title: titleOf(path),
      mapId: "",
      mapPath: path,
      plain: true
    };
    if (this.checks.isRunning(card.id)) return void new Notice(t("ui.note_check_off_running_note"));
    this.startPicked(card, pick);
  }
  /** Finds the sentences first: a selection without one costs nothing. */
  startPicked(card: CheckedCard, pick: CheckPick): void {
    const { plugin, checks } = this;
    checks
      .keysOf(card, pick)
      .then(keys => {
        if (!keys.length) return void new Notice(t("ui.note_check_pick_none"));
        return plugin.confirmAiUsage(plugin.currentModelChoice().model, async () => {
          void checks.start(card, false, keys);
        });
      })
      .catch(error => errorNotice(error));
  }
  openPlain(id: string): void {
    const { plugin, checks } = this;
    const check = checks.look(id);
    if (!check || check.running) return;
    const undo = plainUndo(plugin);
    new NoteCheckModal(plugin.app, checks, id, {
      words: checkWords,
      hasRest,
      rest: () => {
        plugin
          .confirmAiUsage(plugin.currentModelChoice().model, async () => void checks.start(check.card, true))
          .catch(error => errorNotice(error));
      },
      press: { origin: this, record: () => {}, recordPlain: undo.record },
      newest: undo.newest,
      undo: (step, then) => void step.undo().then(then, error => errorNotice(error)),
      show: sentence => {
        const file = plugin.app.vault.getAbstractFileByPath(check.card.path);
        if (file instanceof TFile) void undo.show(file, sentence).catch(error => errorNotice(error));
      }
    }).open();
  }

  dispose(): void {
    for (const ref of [this.onNote, this.onRename]) if (ref) this.plugin.app.vault.offref(ref);
    if (this.onTab) this.plugin.app.workspace.offref(this.onTab);
    window.clearTimeout(this.waiting);
    window.clearTimeout(this.tabs);
    this.batches.dispose();
    this.checks.dispose();
    for (const notice of this.notices.values()) notice.hide();
    this.notices.clear();
  }
}
const DESKS = new WeakMap<VisualAgentMapPlugin, CheckDesk>();
export function checkDeskOf(plugin: VisualAgentMapPlugin): CheckDesk {
  let desk = DESKS.get(plugin);
  if (!desk) DESKS.set(plugin, (desk = new CheckDesk(plugin)));
  return desk;
}

/** A map was closed, or another one is on the screen. Nothing to do when nothing was ever checked. */
export const followChecks = (plugin: VisualAgentMapPlugin): void => DESKS.get(plugin)?.follow();

export interface NoteCheckHereHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  runAvailability(): Pick<RunAvailability, "bookLock">;
  cardRuns(): Pick<CardRuns, "holds">;
  uiParts(): Pick<UiParts, "openMapModal">;
  noteRecord(): Pick<NoteWriteRecord, "recordNoteWrite">;
  historyTravel(): Pick<HistoryTravel, "undoStep">;
  mapQueue(): Pick<MapQueue, "enqueue">;
  researchPaint(): Pick<ResearchPaint, "followDone">;
  chat(): Pick<ChatView, "transcript" | "refreshBatch"> | null;
  /** The view: it keeps its undo history when a press writes. */
  owner(): object;
}
/** 核對 in one open map: what starts it, the line in the header and the window with the result. */
export class NoteCheckHere {
  constructor(private readonly host: NoteCheckHereHost) {}
  private get desk(): CheckDesk {
    return checkDeskOf(this.host.plugin());
  }
  private get checks(): NoteChecks {
    return this.desk.checks;
  }
  private node(id: string): MapNode | undefined {
    return this.host.session().map?.nodes.find(item => item.id === id);
  }
  /** The last result of a card, until Obsidian is closed. */
  last(id: string): NoteCheck | undefined {
    return this.checks.result(id);
  }
  /** The last check of a card stopped before its end. */
  hasRest(id: string): boolean {
    const check = this.checks.of(id);
    return !!check && hasRest(check);
  }

  /** A check changed: the line in the header and the answers of the chat about its card follow. */
  moved({ card }: NoteCheck): void {
    if (this.host.session().map?.id !== card.mapId) return;
    this.host.researchPaint().followDone(card.mapId);
    const chat = this.host.chat();
    for (const message of chat?.transcript() ?? [])
      if (message.batch?.answers?.some(answer => answer.id === card.id)) chat!.refreshBatch(message);
  }
  /** The same for several cards checked together. */
  movedBatch({ mapId }: CheckBatch): void {
    if (this.host.session().map?.id === mapId) this.host.researchPaint().followDone(mapId);
  }
  /** The check of the card an answer of the chat is about, as the chat tells it. */
  ofAnswer({ id, text, now }: { id: string; text: string; now?: string }): ChatSourceCheck | undefined {
    const check = this.checks.of(id);
    if (!check) return undefined;
    const card = squeezed(Object.values(check.texts).join("\n"));
    const note = this.host.session().notes.get(id);
    // Researched or rewritten since: what the check came to is about words that are gone.
    const rewritten = !check.running && !check.part && !!note && !this.checks.knows(id, note);
    return {
      text: checkWords(check),
      running: check.running,
      whole: !hasRest(check) && !check.gone && !rewritten,
      // A long answer ends in "…".
      otherText: rewritten || (!check.running && !card.includes(squeezed(now ?? text).replace(/…$/, ""))),
      ...(check.items.length && !check.running ? { open: () => this.open(id) } : {})
    };
  }

  /** Why a card cannot be checked now, or null. */
  off(node: MapNode): string | null {
    const plugin = this.host.plugin();
    if (this.host.runAvailability().bookLock([node.id]).ai) return t(CARD_ACTION_REASONS.bookLock);
    if (plugin.settings.webResearch === false) return t("ui.research_needs_web");
    if (this.checks.isRunning(node.id)) return t("ui.note_check_off_running");
    const runs = this.host.cardRuns();
    if (
      runs.holds(node, "write") ||
      runs.holds(node, "tab") ||
      plugin.topicRuns.noteRuns.holds(node.path, "researching")
    )
      return t("ui.note_check_off_ai");
    const note = this.host.session().notes.get(node.id);
    if (!note || (isPlaceholder(note.summary) && !note.detail.trim())) return t("ui.note_check_off_empty");
    return null;
  }
  private cardOf(node: MapNode): CheckedCard {
    const { map, path, notes } = this.host.session();
    return {
      id: node.id,
      path: node.path,
      title: notes.get(node.id)?.title ?? node.path,
      mapId: map!.id,
      mapPath: path
    };
  }
  /** 「核對這幾句」: only the sentences the user selected in this card. */
  startPicked(id: string, pick: CheckPick): void {
    const node = this.node(id);
    if (!node) return;
    const off = this.off(node);
    if (off !== null) return void new Notice(off);
    if (!this.host.plugin().bookAiBlocked()) this.desk.startPicked(this.cardOf(node), pick);
  }
  /** Why several cards cannot be checked now, or null. */
  private offMany(): TranslationKey | null {
    if (this.webOff()) return "ui.research_needs_web";
    const { map } = this.host.session();
    return map && this.desk.batches.of(map.id)?.running ? "ui.note_check_many_off_running" : null;
  }
  /** 核對 of the selected cards: what it takes first, then all of them, told as one. */
  startMany(ids: readonly string[]): void {
    const [only, ...others] = ids;
    if (!others.length) return void (only && this.start(only));
    const off = this.offMany();
    if (off) return void new Notice(t(off));
    const plugin = this.host.plugin();
    const nodes = ids.flatMap(id => this.node(id) ?? []);
    // Those that are left out first: why is what the user has to see.
    const cards = nodes
      .map(node => ({ card: this.cardOf(node), off: this.off(node) }))
      .sort((a, b) => Number(a.off === null) - Number(b.off === null));
    this.host.uiParts().openMapModal(new CheckManyModal(plugin.app, cards, ready => this.startBatch(ready)));
  }
  /** The cards picked in 「怎麼提高可信度」, which said what they take. */
  startPickedCards(ids: readonly string[]): void {
    const [only, ...others] = ids;
    if (!others.length) return void (only && this.start(only));
    const off = this.offMany();
    if (off) return void new Notice(t(off));
    this.startBatch(
      ids.flatMap(id => {
        const node = this.node(id);
        return node && this.off(node) === null ? [this.cardOf(node)] : [];
      })
    );
  }
  private startBatch(cards: CheckedCard[]): void {
    const plugin = this.host.plugin();
    if (cards.length === 1) return void this.start(cards[0].id);
    if (plugin.bookAiBlocked()) return;
    plugin
      .confirmAiUsage(plugin.currentModelChoice().model, async () => void this.desk.batches.start(cards))
      .catch(error => errorNotice(error));
  }
  /** Of these cards, those a full research wrote from the web and nobody compared with the pages since: 「核對」 stands beside them. */
  unchecked(ids: readonly string[]): string[] {
    const { notes } = this.host.session();
    return ids.filter(id => {
      const node = this.node(id);
      const note = notes.get(id);
      const check = this.checks.of(id);
      return (
        !!node &&
        !!note &&
        cardDepth(note) === 2 &&
        !noWebSource(note) &&
        !shownCompared(note) &&
        !check?.running &&
        // One that stopped half-way has its own line with the way on, until the user puts that away.
        !(this.checks.knows(id, note) && !(check?.seen && hasRest(check))) &&
        !this.webOff() &&
        !this.host.runAvailability().bookLock([id]).ai
      );
    });
  }
  private webOff = (): boolean => this.host.plugin().settings.webResearch === false;
  /** What the selection bar calls. That a check is going on it says on a press: the bar is not drawn anew when one ends. */
  readonly cardActions: Pick<CardActionHost, "multiCheck" | "multiCheckOff"> = {
    multiCheck: ids => this.startMany(ids),
    multiCheckOff: () => (this.webOff() ? "ui.research_needs_web" : null)
  };
  private restOfBatch(mapId: string): void {
    const plugin = this.host.plugin();
    const off = this.offMany();
    if (off) return void new Notice(t(off));
    if (plugin.bookAiBlocked()) return;
    plugin
      .confirmAiUsage(plugin.currentModelChoice().model, async () => void this.desk.batches.rest(mapId))
      .catch(error => errorNotice(error));
  }
  /** One window for all the cards of the last batch: those with something to look at come first. */
  openBatch(): void {
    const { map } = this.host.session();
    const { batches, checks } = this.desk;
    const batch = map && batches.of(map.id);
    if (!batch || batch.running) return;
    batches.see(batch.mapId);
    const cards = (): ManyCards => {
      const left = openCards(this.desk, batch);
      const later = notBegun(this.desk, batch, left);
      const rows = batch.cards.map(card => {
        const check = checks.result(card.id);
        const shown = !!check && !check.running && !!check.items.length;
        const open = check && !later.has(card) ? openIn(check) : 0;
        // A sentence the user changed since is not compared either.
        const waits = left.has(card) || !!check?.items.some(item => item.done === "edited");
        const note =
          check?.gone || (shown && !later.has(card))
            ? checkWords(check)
            : t(shown ? "ui.note_check_many_before" : "ui.note_check_kind_left");
        return { id: card.id, title: card.title, open, shown, note, waits };
      });
      return {
        ids: rows.map(row => row.id),
        look: rows.filter(row => row.shown && row.open).sort((a, b) => b.open - a.open),
        fine: rows.filter(row => !(row.shown && row.open) && !row.waits),
        left: rows.filter(row => !(row.shown && row.open) && row.waits),
        words: batchWords(this.desk, batch),
        hasRest: batches.left(batch).length > 0
      };
    };
    const { look, fine, left } = cards();
    const first = [...look, ...fine, ...left].find(row => row.shown);
    if (first) this.show(first.id, { cards, rest: () => this.restOfBatch(batch.mapId) });
  }
  /** From the card's AI menu, the chat, or 「把剩下的做完」 (`rest`). True when it started. */
  start(id: string, rest = false): boolean {
    const plugin = this.host.plugin();
    const node = this.node(id);
    if (!this.host.session().map || !node) return false;
    const off = this.off(node);
    if (off !== null) {
      new Notice(off);
      return false;
    }
    if (plugin.bookAiBlocked()) return false;
    const card = this.cardOf(node);
    // The first AI use of all asks, and an AI that is not signed in says so, as every other start of AI does.
    plugin
      .confirmAiUsage(plugin.currentModelChoice().model, async () => {
        // It goes on by itself; starting the same card twice is refused there.
        void this.checks.start(card, rest);
      })
      .catch(error => errorNotice(error));
    return true;
  }

  open(id: string): void {
    this.show(id);
  }
  private show(id: string, many?: ManyChecked): void {
    const { host } = this;
    const plugin = host.plugin();
    const check = this.checks.look(id);
    if (!check || check.running) return;
    const newest = (): Action | undefined => host.session().history.undoEntry;
    host.uiParts().openMapModal(
      new NoteCheckModal(plugin.app, this.checks, id, {
        words: checkWords,
        hasRest,
        rest: () => void this.start(id, true),
        ...(many ? { many } : {}),
        press: {
          origin: host.owner(),
          record: (path, before, after, exact) =>
            host.noteRecord().recordNoteWrite(path, before, after, t("ui.note_check_history"), true, exact)
        },
        newest,
        undo: (step, then) => {
          host.historyTravel().undoStep(step);
          // Behind it in the same queue.
          host.mapQueue().enqueue(then);
        },
        show: (sentence, of) => {
          try {
            withNoteFile(plugin.repo, this.checks.of(of)?.card.path ?? check.card.path, file =>
              plugin.openDetails(file, "user", undefined, sentence).catch(error => errorNotice(error))
            );
          } catch (error) {
            errorNotice(error); // the note was moved or deleted since
          }
        }
      })
    );
  }

  /** 「核對中」 with 「停止核對」, then 「核對好了，2 句要看 ✕」: in the header row, in the place of what a run says. */
  render(parent: HTMLElement, clock: Pick<ResearchStageClock, "showRun">): void {
    const { map } = this.host.session();
    const { checks, desk } = this;
    if (!map) return;
    const batch = desk.batches.of(map.id);
    const all = checks.onMap(map.id).filter(check => map.nodes.some(node => node.id === check.card.id));
    const running = all.filter(check => check.running);
    const chip = (title: string): HTMLElement => {
      parent.addClass("has-run");
      const el = parent.createDiv("vam-research-rest vam-saved-card vam-check-line");
      el.title = title;
      return el;
    };
    if (running.length || batch?.running) {
      const text = batch?.running
        ? batchWords(desk, batch)
        : running.length > 1
          ? t("ui.note_check_running_0", running.length)
          : t("ui.note_check_running");
      const el = chip(running.map(check => check.card.title).join("\n"));
      parent.addClass("has-clock");
      const line = el.createSpan();
      line.createSpan({ text, attr: { role: "status" } });
      // Of several checked each by itself the one that runs longest.
      clock.showRun(line, batch?.running ? batch.clock : running[0].clock);
      el.createEl("button", { text: t("ui.note_check_stop"), attr: { type: "button" } }).addEventListener(
        "click",
        () => {
          if (batch) desk.batches.stop(batch.mapId);
          for (const check of running) checks.stop(check.card.id);
        }
      );
      return;
    }
    const close = (el: HTMLElement): void =>
      el
        .createEl("button", {
          cls: "vam-just-done-close",
          text: "✕",
          attr: { type: "button", title: t("ui.close"), "aria-label": t("ui.close") }
        })
        .addEventListener("click", () => {
          if (batch) desk.batches.see(batch.mapId);
          for (const { card } of all) checks.see(card.id);
        });
    // One at a time, the newest: with it seen the one before it comes up; the ✕ puts all of them away.
    const check = all.filter(item => !item.seen).at(-1);
    // Several cards checked with one press are one line, in the place of theirs.
    if (batch && !batch.seen && (!check || batch.ended.get(check.card.id) === check)) {
      const text = batchWords(desk, batch);
      const el = chip(text);
      if (hasItems(desk, batch))
        el.createEl("button", { text, attr: { type: "button", dir: "auto" } }).addEventListener("click", () =>
          this.openBatch()
        );
      else el.createSpan({ text, attr: { role: "status", dir: "auto" } });
      if (desk.batches.left(batch).length)
        el.createEl("button", { text: t("ui.note_check_rest"), attr: { type: "button" } }).addEventListener(
          "click",
          () => this.restOfBatch(batch.mapId)
        );
      return close(el);
    }
    if (!check) return;
    const text = checkWords(check);
    // A narrow row cuts the words short.
    const el = chip(`${check.card.title}: ${text}`);
    const opens = check.items.length > 0;
    if (opens)
      el.createEl("button", { text, attr: { type: "button", dir: "auto" } }).addEventListener("click", () =>
        this.open(check.card.id)
      );
    else el.createSpan({ text, attr: { role: "status", dir: "auto" } });
    if (hasRest(check))
      el.createEl("button", { text: t("ui.note_check_rest"), attr: { type: "button" } }).addEventListener("click", () =>
        this.start(check.card.id, true)
      );
    close(el);
  }
}
