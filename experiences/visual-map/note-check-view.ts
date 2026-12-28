import { Notice, type EventRef } from "obsidian";
import { chooseContentLanguage } from "../../core/content-language";
import { isOpen } from "../../core/note-check";
import { isPlaceholder } from "../../core/note-placeholder";
import { t, type TranslationKey } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import type { MapNode } from "../../map-model";
import { backgroundResultNotice } from "../../ui/background-run";
import { CARD_ACTION_REASONS } from "./card-actions";
import type { CardRuns } from "./card-runs";
import { withNoteFile } from "./map-copy/map-copies";
import { NoteCheckModal } from "./note-check-modal";
import { NoteChecks, type NoteCheck } from "./note-check-run";
import { errorNotice } from "./note-style-picker";
import type { HistoryTravel } from "./history-travel";
import type { ChatView } from "./chat-view";
import type { ChatSourceCheck } from "./map-chat-types";
import type { ResearchPaint } from "./research-paint";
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
/** What became of a check, in one sentence. */
export function checkWords(check: NoteCheck): string {
  if (check.running) return t("ui.note_check_running");
  if (check.why || check.gone) {
    // Whoever pressed Stop knows why.
    if (check.why === "stopped" && !check.items.length) return t("ui.note_check_unfinished_none");
    const why = t(
      check.gone ? "ui.note_check_why_gone" : ((check.why && REASONS[check.why]) ?? "ui.note_check_why_failed")
    );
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

/** The checks of one plugin, what an open map shows of them, and a Notice for a map that is not open. */
class CheckDesk {
  readonly checks: NoteChecks;
  /** The Notice that stands for a check whose map is not open. */
  private readonly notices = new Map<string, Notice>();
  constructor(private readonly plugin: VisualAgentMapPlugin) {
    this.checks = new NoteChecks({
      proof: () => plugin.topicRuns.proofPorts()!,
      repository: () => plugin.repo,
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
      this.tell(check);
    });
  }
  /** An undo, or the user in the note: what is said of a check holds for the note as it is now. From the first check on. */
  private listen(): void {
    this.onNote ??= this.plugin.app.vault.on("modify", file => {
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
  }
  private onNote: EventRef | undefined;
  private readonly touched = new Set<string>();
  private waiting = 0;
  private viewOf(mapId: string): VisualAgentMapView | undefined {
    return this.plugin.views().find(view => !view.closed && view.map?.id === mapId);
  }
  /** A check of a map that is on no screen: that it goes on, with Stop, and once what it came to. An open map says both itself. */
  private tell(check: NoteCheck): void {
    const { id, mapId, title, mapPath } = check.card;
    const notice = this.notices.get(id);
    if (this.viewOf(mapId)) {
      notice?.hide();
      this.notices.delete(id);
      // Said there: closing the map later does not say it once more.
      if (!check.running) this.told.add(check);
      return;
    }
    if (check.running) {
      if (notice) return;
      const stop = { label: t("ui.note_check_stop"), open: () => this.checks.stop(id) };
      this.notices.set(id, backgroundResultNotice(`${title}: ${t("ui.note_check_running")}`, stop, 0));
      return;
    }
    if (!notice && check.seen) return;
    notice?.hide();
    this.notices.delete(id);
    if (this.told.has(check)) return;
    this.told.add(check);
    const see = {
      label: t("ui.note_check_see"),
      open: () =>
        void this.plugin
          .openMapInNewTab(mapPath)
          .then(view => view?.noteCheck.open(id))
          .catch(error => errorNotice(error))
    };
    backgroundResultNotice(`${title}: ${checkWords(check)}`, check.items.length ? see : undefined, 15000);
  }
  private readonly told = new WeakSet<NoteCheck>();
  /** A map was closed or opened: who tells of a running check may have changed. */
  follow(): void {
    for (const check of this.checks.running()) this.tell(check);
  }
  dispose(): void {
    if (this.onNote) this.plugin.app.vault.offref(this.onNote);
    window.clearTimeout(this.waiting);
    this.checks.dispose();
    for (const notice of this.notices.values()) notice.hide();
    this.notices.clear();
  }
}
const DESKS = new WeakMap<VisualAgentMapPlugin, CheckDesk>();
export function checkDeskOf(plugin: VisualAgentMapPlugin): CheckDesk {
  let desk = DESKS.get(plugin);
  if (!desk) {
    const made = (desk = new CheckDesk(plugin));
    DESKS.set(plugin, made);
    plugin.register(() => made.dispose());
  }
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
  private get checks(): NoteChecks {
    return checkDeskOf(this.host.plugin()).checks;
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
  /** The check of the card an answer of the chat is about, as the chat tells it. */
  ofAnswer({ id, text, now }: { id: string; text: string; now?: string }): ChatSourceCheck | undefined {
    const check = this.checks.of(id);
    if (!check) return undefined;
    const card = squeezed(Object.values(check.texts).join("\n"));
    return {
      text: checkWords(check),
      running: check.running,
      whole: !hasRest(check) && !check.gone,
      // A long answer ends in "…".
      otherText: !check.running && !card.includes(squeezed(now ?? text).replace(/…$/, "")),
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
  /** From the card's AI menu, the chat, or 「把剩下的做完」 (`rest`). True when it started. */
  start(id: string, rest = false): boolean {
    const plugin = this.host.plugin();
    const { map, path, notes } = this.host.session();
    const node = this.node(id);
    if (!map || !node) return false;
    const off = this.off(node);
    if (off !== null) {
      new Notice(off);
      return false;
    }
    if (plugin.bookAiBlocked()) return false;
    const card = { id, path: node.path, title: notes.get(id)?.title ?? node.path, mapId: map.id, mapPath: path };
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
        show: sentence => {
          try {
            withNoteFile(plugin.repo, check.card.path, file =>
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
  render(parent: HTMLElement): void {
    const { map } = this.host.session();
    const { checks } = this;
    if (!map) return;
    const all = checks.onMap(map.id).filter(check => map.nodes.some(node => node.id === check.card.id));
    const running = all.filter(check => check.running);
    const chip = (title: string): HTMLElement => {
      parent.addClass("has-run");
      const el = parent.createDiv("vam-research-rest vam-saved-card vam-check-line");
      el.title = title;
      return el;
    };
    if (running.length) {
      const text = running.length > 1 ? t("ui.note_check_running_0", running.length) : t("ui.note_check_running");
      const el = chip(running.map(check => check.card.title).join("\n"));
      el.createSpan({ text, attr: { role: "status" } });
      el.createEl("button", { text: t("ui.note_check_stop"), attr: { type: "button" } }).addEventListener(
        "click",
        () => {
          for (const check of running) checks.stop(check.card.id);
        }
      );
      return;
    }
    // One at a time, the newest: with it seen the one before it comes up; the ✕ puts all of them away.
    const check = all.filter(item => !item.seen).at(-1);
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
    const close = t("ui.close");
    el.createEl("button", {
      cls: "vam-just-done-close",
      text: "✕",
      attr: { type: "button", title: close, "aria-label": close }
    }).addEventListener("click", () => {
      for (const { card } of all) checks.see(card.id);
    });
  }
}
