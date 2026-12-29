import { historyShelfOf } from "./session/history-shelf";
import type { ChatTurns } from "./chat-turns";
import { type LooseNotes } from "./loose-notes";
import { type MapSession, type Action } from "./session/map-session";
import { type NoteStyleStore } from "../../ai/note-style-store";
import { type MapWrite } from "./map-write";
import { type CardFit } from "./card-fit";
import { type MapChatPanel } from "./map-chat";
import { type CardTaskContext } from "./card-task-context";
import { type ChatUndo } from "./chat-undo";
import { type MapDocument, type MapNode } from "../../map-model";
import { type History } from "../../map-history";
import { Notice } from "obsidian";
import { t, noteLanguageOf } from "../../i18n";
import { cardOutputLanguage, existingNoteLanguage } from "../../core/content-language";
import { canonicalDetail } from "../../ai/result-utils";
import { type ChatRun } from "./chat-action-writer";
import type VisualAgentMapPlugin from "../../main";
import { justDoneOf } from "./just-done";

export interface HistoryTravelHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  mapWrite(): MapWrite;
  cardFit(): CardFit;
  /** Runs `work` once the map shows the change that was just drawn. */
  whenShown(work: () => void): void;
  render(): void;
  chat(): MapChatPanel | null;
  contentEl(): HTMLElement;
  enqueue(work: () => Promise<void>): void;
  /** The marks of the cards just done, and the Undo beside them, are drawn again. */
  followDone(mapId: string): void;
  noteStyles(): NoteStyleStore;
  cardContext(): CardTaskContext;
  chatTurns(): Pick<ChatTurns, "closeReply">;
  looseNotes(): LooseNotes;
}

/** This view's undo steps: moving along them, their two buttons, dropping them, and the one step a chat reply leaves. */
export class HistoryTravel {
  constructor(private readonly host: HistoryTravelHost) {}
  /** The ▾ beside Undo: what left the map on any day (recently-removed.ts). */
  renderRecentlyRemoved(parent: HTMLElement): void {
    this.host.looseNotes().renderRecentlyRemoved(parent);
  }
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get history(): History<Action> {
    return this.host.session().history;
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private render(): void {
    this.host.render();
  }
  private get chat(): MapChatPanel | null {
    return this.host.chat();
  }
  private get contentEl(): HTMLElement {
    return this.host.contentEl();
  }
  private get noteStyles(): NoteStyleStore {
    return this.host.noteStyles();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  /** Another view changed a note by AI: this view's undo steps no longer match it. */
  clearUndoHistory(): void {
    this.history.clear();
  }
  async travel(redo: boolean): Promise<void> {
    // Undo and redo replace Map.md like any change: an outside edit goes through the same conflict window first.
    // The flag only counts for this click: a value left by another path must not show the notice.
    this.mapWrite.adoptedHeldMap = false;
    if (
      this.map &&
      this.path &&
      (redo ? this.history.canRedo : this.history.canUndo) &&
      (await this.mapWrite.resolveMapConflict())
    ) {
      await this.mapWrite.persist();
      await this.mapWrite.hydrate();
      this.render();
      return;
    }
    if (this.mapWrite.adoptedHeldMap) {
      // The step this click would have undone or redone is gone with the history: say so instead of doing nothing.
      this.mapWrite.adoptedHeldMap = false;
      await this.mapWrite.hydrate();
      this.render();
      new Notice(t("ui.map_chat_history_reset_by_other_tab"));
      return;
    }
    const action = redo ? this.history.redo() : this.history.undo();
    if (!action) return;
    try {
      const heights = this.host.cardFit().heights.last;
      await (redo ? action.redo() : action.undo());
      if (this.map)
        for (const step of this.history.stepsIn(action))
          justDoneOf(this.plugin)[redo ? "redone" : "undone"](this.map.id, step);
      await this.mapWrite.hydrate();
      this.render();
      this.host.whenShown(() => this.host.cardFit().settleAgain(this.history.grownIn(action), heights));
      // A run's step goes on without the cards that changed since: say which stay as they are.
      const kept = (action as { skipped?: string[] }).skipped;
      if (kept?.length) new Notice(t("ui.history_kept_cards_0", [...new Set(kept)].join(t("ui.proof_join"))));
    } catch (error) {
      if (redo) this.history.undo();
      else this.history.redo();
      // The step is back where it was: whatever was drawn from its place meanwhile follows.
      this.updateHistoryButtons();
      throw error;
    }
  }
  /** A reply in the open chat has the 「復原」 of this step: no other place offers it as well. */
  offeredByReply(step: object): boolean {
    return !!this.chat?.showsUndoOf(step);
  }
  /** Undoes `step`, and before it the diagrams VAM added to its notes since; nothing when anything else came after it. */
  async travelBackTo(step: Action): Promise<void> {
    for (let left = this.history.stepsBackTo(step); left > 0; left--) {
      // An undo that did not go through (the map was changed outside) ends it.
      if (this.history.stepsBackTo(step) !== left) return;
      await this.travel(false);
    }
  }
  /** Takes `step` back while nothing else was done after it (the 「復原」 beside a card just made). */
  undoStep(step: Action): void {
    this.host.enqueue(() => this.travelBackTo(step));
  }
  updateHistoryButtons(): void {
    // A reply's "Undo this reply" button follows redo / undo done by hand too.
    this.chat?.refreshReplyUndo();
    // So does the one beside a card just merged or integrated.
    if (this.map && justDoneOf(this.plugin).stepOf(this.map.id)) this.host.followDone(this.map.id);
    const undo = this.contentEl?.querySelector<HTMLButtonElement>("[data-history=undo]"),
      redo = this.contentEl?.querySelector<HTMLButtonElement>("[data-history=redo]");
    const label = (button: HTMLButtonElement, text: string): void => {
      if (button.dataset.icon) button.setAttr("aria-label", text);
      else button.setText(text);
    };
    if (undo) {
      undo.disabled = !this.history.canUndo;
      label(undo, this.history.undoEntry?.label ? t("ui.undo_0", this.history.undoEntry.label) : t("ui.undo"));
    }
    if (redo) {
      redo.disabled = !this.history.canRedo;
      label(redo, this.history.redoEntry?.label ? t("ui.redo_0", this.history.redoEntry.label) : t("ui.redo"));
    }
  }
  /** The research's canonical Detail step for a card's own style (no Notice, nothing written); identity for "AI suggested". */
  async chatCanonicalDetailOf(node: MapNode): Promise<(detail: string) => string> {
    const note = await this.plugin.repo.readNote(node.path, this.map ?? undefined);
    await this.noteStyles.refresh();
    const language = cardOutputLanguage(
      this.map,
      this.plugin.settings.language,
      note.title,
      existingNoteLanguage(note)
    );
    const style = this.cardContext.topicStyle(note, undefined, language);
    if (style.aiSections) return detail => detail;
    return detail => canonicalDetail(detail, noteLanguageOf(language), style.template);
  }
  /** The end of a reply's writes: its one undo step, and the other tabs of the maps it touched forget their history. */
  async closeChatReply(
    run: ChatRun,
    path: string,
    touched: Set<string>,
    record: Parameters<ChatUndo["closeReply"]>[3],
    own: boolean,
    wrote: boolean
  ): Promise<void> {
    await this.host.chatTurns().closeReply(run, path, touched, record, own, wrote);
    if (wrote) {
      for (const view of this.plugin.views())
        if (view.historyTravel !== this && touched.has(view.mapPath)) view.historyTravel.clearUndoHistory();
      for (const path of touched) historyShelfOf(this.plugin).forget(path);
      this.updateHistoryButtons();
      // While the reply was applied its cards were not looked at. A new card with a long summary makes room now, in the reply's own
      // undo step; left alone it covers the next card until the map is opened again.
      this.host.cardFit().settleCardHeights();
    }
  }
}
