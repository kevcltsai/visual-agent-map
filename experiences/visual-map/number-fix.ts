import { setIcon } from "obsidian";
import { t, type TranslationKey } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import type { MapDocument, MapNode } from "../../map-model";
import type { HistoryTravel } from "./history-travel";
import { NumberDoneModal, NumberRowsModal, type NumberFixDone } from "./number-fix-modals";
import { numberChangesOf, type NumberRow } from "./number-changes";
import type { ResearchBar } from "./research-bar";
import type { ResearchStageClock } from "./research-stage-clock";
import type { Action, MapSession } from "./session/map-session";
import type { TreeProofControl } from "./tree-proof-control";
import type { TreeProofResult } from "./tree-proof-run";
import type { UiParts } from "./ui-parts";

export interface NumberFixHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  treeProof(): Pick<TreeProofControl, "startTreeProof" | "stopTreeProof" | "proof">;
  researchBar(): Pick<ResearchBar, "researchAllRunning" | "proofOffered">;
  historyTravel(): Pick<HistoryTravel, "undoStep">;
  uiParts(): Pick<UiParts, "openMapModal">;
  /** A card is being written by a run that is not of the whole map. */
  writing(): boolean;
  show(id: string): void;
  render(): void;
}

/** What a fix did, until it is put away or undone. */
interface Done extends NumberFixDone {
  mapId: string;
  /** The changed cards it was about, and those it changed: another one means there is something new to tell. */
  sources: Set<string>;
  step: Action | null;
  /** Stopped halfway: the cards still behind are told as before, with the ones to look at beside them. */
  stopped: boolean;
}

const LEFT_WHY: Partial<Record<string, TranslationKey>> = {
  locked: "ui.number_fix_left_locked",
  calc: "ui.number_fix_left_refused",
  source: "ui.number_fix_left_source",
  refused: "ui.number_fix_left_refused",
  old: "ui.number_fix_left_missed",
  edited: "ui.number_fix_left_edited",
  back: "ui.number_fix_left_back",
  half: "ui.number_fix_left_half"
};
/** Why a card was not read at all. */
const NOT_READ: Partial<Record<string, TranslationKey>> = {
  busy: "ui.number_fix_left_busy",
  "too long": "ui.number_fix_left_long",
  failed: "ui.number_fix_left_no_answer"
};
/** The text is in line, but a part made from it is not: told although the card counts as changed. */
const PART_LEFT: Partial<Record<string, TranslationKey>> = {
  preview: "ui.number_fix_left_preview",
  chart: "ui.number_fix_left_chart",
  unsure: "ui.number_fix_left_unsure"
};

/** 「AI 改了 6 個數字，6 張卡還寫著舊的」 above the map: one press brings the cards in line, another goes back, and a window with each number. */
export class NumberFix {
  private running = false;
  private done: Done | null = null;
  constructor(private readonly host: NumberFixHost) {}

  /** The line shows the progress and Stop, so the toolbar shows neither. */
  get isRunning(): boolean {
    return this.running;
  }
  /** Draws what there is to say; false: nothing. */
  paint(parent: HTMLElement, nodes: readonly MapNode[], clock: Pick<ResearchStageClock, "showRun">): boolean {
    const { map, notes, history } = this.host.session();
    if (!map) return false;
    const store = numberChangesOf(this.host.plugin());
    const rows = store.rows(map.id, nodes, notes);
    if (this.running) {
      const run = this.host.treeProof().proof;
      const box = this.box(parent, false);
      parent.addClass("has-clock");
      const line = box.createSpan("vam-number-fix-text");
      line.createSpan({
        text: run?.total ? t("ui.number_fix_running_0_1", run.done, run.total) : t("ui.number_fix_running"),
        attr: { role: "status" }
      });
      clock.showRun(line, run?.clock);
      this.button(box, "vam-number-fix-stop", t("ui.related_stop"), undefined, () =>
        this.host.treeProof().stopTreeProof()
      );
      return true;
    }
    // Numbers still move while a research writes: told when it is through.
    if (this.host.researchBar().researchAllRunning() || this.host.writing()) return false;
    const { done } = this;
    if (
      done &&
      (done.mapId !== map.id || (done.step && !history.holds(done.step)) || rows.some(row => !done.sources.has(row.id)))
    )
      this.done = null;
    const offered = rows.length > 0 && this.host.researchBar().proofOffered();
    if (this.done && !(this.done.stopped && offered)) this.paintDone(parent, this.done);
    else if (offered) this.paintRows(parent, rows, this.done?.left ?? []);
    else return false;
    return true;
  }

  /** `spoken`: all of it is read aloud; not while a clock runs in it. */
  private box(parent: HTMLElement, spoken = true): HTMLElement {
    parent.addClass("has-run", "has-numbers");
    return parent.createDiv({ cls: "vam-number-fix", attr: spoken ? { role: "status" } : {} });
  }
  private tell(box: HTMLElement, parts: readonly string[]): void {
    const text = box.createDiv({ cls: "vam-number-fix-text", attr: { title: parts.join(t("ui.proof_join")) } });
    for (const part of parts) text.createSpan({ text: part });
  }
  private button(parent: HTMLElement, cls: string, text: string, hint: string | undefined, run: () => void): void {
    parent
      .createEl("button", {
        cls,
        text,
        attr: { type: "button", ...(hint ? { title: hint, "aria-label": `${text}: ${hint}` } : {}) }
      })
      .addEventListener("click", run);
  }
  private close(parent: HTMLElement, hint: string): void {
    parent
      .createEl("button", {
        cls: "vam-just-done-close",
        text: "✕",
        attr: { type: "button", title: hint, "aria-label": hint }
      })
      .addEventListener("click", () => this.putAway());
  }
  private putAway(): void {
    const { map } = this.host.session();
    this.done = null;
    if (map) numberChangesOf(this.host.plugin()).drop(map.id);
    this.host.render();
  }

  private paintRows(parent: HTMLElement, rows: readonly NumberRow[], left: Done["left"]): void {
    const box = this.box(parent);
    const numbers = rows.reduce((sum, row) => sum + row.changes.length, 0);
    const cards = new Set(rows.flatMap(row => row.quotedIn)).size;
    const by = new Set(rows.map(row => row.by));
    const key =
      by.size > 1 || by.has("unknown")
        ? "ui.number_fix_by_both_0_1"
        : by.has("user")
          ? "ui.number_fix_by_you_0_1"
          : "ui.number_fix_by_ai_0_1";
    const parts = [t(key, numbers, cards), ...(left.length ? [t("ui.number_fix_done_look_0", left.length)] : [])];
    this.tell(box, parts);
    this.button(box, "vam-number-fix-new", t("ui.number_fix_new"), t("ui.number_fix_new_hint"), () =>
      this.start(rows, new Set())
    );
    this.button(box, "vam-number-fix-old", t("ui.number_fix_old"), t("ui.number_fix_old_hint"), () =>
      this.start(rows, new Set(rows.map(row => row.id)))
    );
    this.button(box, "vam-number-fix-more", t("ui.number_fix_details"), undefined, () =>
      this.host.uiParts().openMapModal(
        new NumberRowsModal(
          this.host.plugin().app,
          rows,
          {
            titleOf: id => this.titleOf(id),
            show: id => this.host.show(id),
            start: old => this.start(rows, old)
          },
          left
        )
      )
    );
    this.close(box, t("ui.number_fix_close"));
  }

  private paintDone(parent: HTMLElement, done: Done): void {
    const box = this.box(parent);
    // A card the user still has to look at is not told as done.
    const left = new Set(done.left.map(item => item.id));
    const cards = new Set(done.changed.map(item => item.card).filter(id => !left.has(id))).size;
    const look = done.left.filter(item => LOOK.has(item.why)).length;
    const parts = [
      ...(cards ? [t("ui.number_fix_done_0", cards)] : []),
      ...(done.kept.length ? [t("ui.number_fix_done_kept_0", done.kept.length)] : []),
      ...(look ? [t("ui.number_fix_done_look_0", look)] : []),
      ...(left.size > look ? [t("ui.number_fix_done_left_0", left.size - look)] : [])
    ];
    this.tell(box, parts);
    const { step } = done;
    if (step && this.host.session().history.stepsBackTo(step)) {
      const undo = box.createEl("button", { cls: "vam-number-fix-old", attr: { type: "button" } });
      setIcon(undo.createSpan("vam-number-fix-icon"), "undo-2");
      undo.createSpan({ text: t("ui.undo") });
      undo.addEventListener("click", () => this.host.historyTravel().undoStep(step));
    }
    this.button(box, "vam-number-fix-more", t("ui.number_fix_details"), undefined, () =>
      this.host.uiParts().openMapModal(
        new NumberDoneModal(this.host.plugin().app, done, {
          titleOf: id => this.titleOf(id),
          show: id => this.host.show(id)
        })
      )
    );
    this.close(box, t("ui.close"));
  }
  private titleOf(id: string): string {
    return this.host.session().notes.get(id)?.title ?? "";
  }

  /** `old`: the changed cards that go back to what they were; the numbers of the others count. */
  private start(rows: readonly NumberRow[], old: ReadonlySet<string>): void {
    const { map } = this.host.session();
    if (!map || this.running) return;
    const store = numberChangesOf(this.host.plugin());
    const restore = new Map(
      rows.flatMap(({ id }) => {
        const before = old.has(id) ? store.before(map.id, id) : undefined;
        return before ? [[id, before] as const] : [];
      })
    );
    const earlier = this.done?.stopped ? this.done.left : [];
    this.running = true;
    void this.host
      .treeProof()
      .startTreeProof(undefined, {
        sources: new Map(rows.flatMap(({ id }) => (old.has(id) ? [] : [[id, store.texts(map.id, id)] as const]))),
        byAi: new Set(rows.flatMap(({ id, by }) => (by === "ai" ? [id] : []))),
        restore,
        ended: ({ result, step, notRestored }) => {
          const wrote = new Set(result.changed.map(item => item.card));
          let left = this.leftOf(result, notRestored, new Set(rows.map(row => row.id)));
          // Stopped: what is not done yet is told as before; a card that was written and needs a look is told too.
          if (result.stopped) {
            const behind = new Set(this.rows(map).flatMap(row => row.quotedIn));
            left = left.filter(item => wrote.has(item.id) && !behind.has(item.id));
          }
          const again = new Set(left.map(item => item.id));
          // All goes back: what the stopped run left to look at in a card went with the text it had written there.
          const allBack = restore.size === rows.length;
          const past = this.stillThere(earlier).filter(item => !again.has(item.id) && !(allBack && wrote.has(item.id)));
          left = [...left, ...past];
          if (result.stopped && !left.length) return;
          this.done = {
            mapId: map.id,
            changed: result.changed,
            kept: [...restore.keys()].filter(id => !notRestored.includes(id)),
            left,
            sources: new Set([...rows.map(row => row.id), ...result.changed.map(item => item.card)]),
            step,
            stopped: result.stopped
          };
        }
      })
      .finally(() => {
        this.running = false;
        this.host.render();
      });
  }
  /** Without the sentences the user has changed since. */
  private stillThere(left: NumberFixDone["left"]): NumberFixDone["left"] {
    const { notes } = this.host.session();
    return left.flatMap(item => {
      const note = notes.get(item.id);
      const sentences = item.sentences?.filter(text => `${note?.summary}\n${note?.detail}`.includes(text));
      return item.why === "ui.number_fix_left_unsure" && !sentences?.length ? [] : [{ ...item, sentences }];
    });
  }
  private rows(map: MapDocument): NumberRow[] {
    return numberChangesOf(this.host.plugin()).rows(map.id, map.nodes, this.host.session().notes);
  }
  /** The cards that still show an old number, looked up in the notes, and those the run could not read; each with the reason it gave. */
  private leftOf(
    result: TreeProofResult,
    notRestored: readonly string[],
    /** The cards whose numbers changed before the run: they are what the others follow. */
    sources: ReadonlySet<string> = new Set()
  ): NumberFixDone["left"] {
    const { map } = this.host.session();
    if (!map) return [];
    const rows = this.rows(map);
    const changed = new Set(result.changed.map(item => item.card));
    const failed = new Map<string, TranslationKey>(notRestored.map(id => [id, LEFT_FAILED]));
    const reasons = new Map<string, TranslationKey>();
    const parts = new Map<string, TranslationKey>();
    /** The preview and the charts are told each, also beside another reason. */
    const behind = new Map<string, TranslationKey[]>();
    for (const { card, reason } of result.notProofread)
      if (changed.has(card)) parts.set(card, LEFT_UNREAD);
      else failed.set(card, NOT_READ[reason] ?? LEFT_FAILED);
    const still = rows.flatMap(row => (notRestored.includes(row.id) ? [] : row.quotedIn));
    /** Its numbers are the new ones: the run wrote it, or the others follow it and it quotes nothing old. */
    const right = (card: string): boolean => changed.has(card) || (sources.has(card) && !still.includes(card));
    const refused = new Set<string>();
    const own = new Set<string>();
    for (const { card, reason } of result.notChanged) {
      const part = PART_LEFT[reason];
      // The preview is surely old, the others only may be.
      if (part) {
        parts.set(card, reason === "preview" ? part : (parts.get(card) ?? part));
        if (reason !== "unsure") behind.set(card, [...new Set([...(behind.get(card) ?? []), part])]);
      }
      // Only a wrong answer about a card whose own number is right: nothing to do there.
      else if (reason === "cited" || reason === "readonly") refused.add(card);
      // The user's own text stayed, and the card with it: something to do unless its numbers are right.
      else if (reason === "own") own.add(card);
      // Its text is new and has no old quote; only a further change did not go in.
      else if (right(card) && MORE.has(reason)) parts.set(card, parts.get(card) ?? LEFT_MORE);
      // Of several the first: the others mostly follow from it.
      else if (!reasons.has(card)) reasons.set(card, LEFT_WHY[reason] ?? LEFT_FAILED);
    }
    for (const id of result.outdated) reasons.set(id, "ui.number_fix_left_locked");
    const sentences = new Map(result.unsure.map(item => [item.card, item.sentences]));
    const stayed = [...own].filter(id => still.includes(id) || !right(id));
    return [...new Set([...still, ...failed.keys(), ...reasons.keys(), ...parts.keys(), ...stayed])].map(id => {
      const why =
        failed.get(id) ??
        reasons.get(id) ??
        (stayed.includes(id) ? "ui.number_fix_left_own" : undefined) ??
        (refused.has(id) && still.includes(id)
          ? "ui.number_fix_left_refused"
          : (parts.get(id) ?? "ui.number_fix_left_none"));
      const also = changed.has(id) ? (behind.get(id) ?? []).filter(item => item !== why) : [];
      return {
        id,
        why,
        ...(also.length ? { also } : {}),
        ...(sentences.has(id) ? { sentences: sentences.get(id) } : {})
      };
    });
  }
}
const LEFT_UNREAD: TranslationKey = "ui.number_fix_left_unread";
const LEFT_MORE: TranslationKey = "ui.number_fix_left_more";
const MORE: ReadonlySet<string> = new Set(["calc", "source", "refused", "old"]);
/** The text is new; there may be nothing to do. */
const LOOK: ReadonlySet<TranslationKey> = new Set([
  "ui.number_fix_left_unsure",
  "ui.number_fix_left_chart",
  LEFT_UNREAD,
  LEFT_MORE
]);
const LEFT_FAILED: TranslationKey = "ui.number_fix_left_failed";
