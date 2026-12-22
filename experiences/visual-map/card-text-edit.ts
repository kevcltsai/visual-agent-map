import { SUMMARY_MANUAL } from "../../core/detail-ai-hash";
import { questionForUser, settleQuestion } from "../../core/open-questions";
import { CardQuestionModal } from "./card-question";
import type { TreeProofControl } from "./tree-proof-control";
import { type TransactionEntry } from "./map-transaction";
import { t } from "../../i18n";
import { type App, Notice, TFile } from "obsidian";
import { titleProblemText } from "../../ui/modals/title-check";
import { type MapNode } from "../../map-model";
import { type Note, isPlaceholder } from "../../repository";
import { type CanvasHold } from "./canvas-hold";
import { isEditableTarget } from "./editable-target";
import { type ChatPicture } from "./chat-picture";
import { type MapCanvas } from "./map-canvas";
import { type MapQueue } from "./map-queue";
import { type MapWrite } from "./map-write";
import { type NoteLoading } from "./note-loading";
import { type PresentationState } from "./presentation-mode";
import { type TopicSelection } from "./topic-selection";
import { type Action, type MapSession } from "./session/map-session";

const growSummaryInput = (area: HTMLTextAreaElement): void => {
  area.setCssProps({ "--vam-summary-height": "auto" });
  area.setCssProps({ "--vam-summary-height": `${area.scrollHeight}px` });
};

/** What typing a name or summary in place needs from the map view. */
export interface CardTextEditHost {
  session(): MapSession;
  app(): App;
  canvasHold(): CanvasHold;
  chatPicture(): ChatPicture;
  closed(): boolean;
  contentEl(): HTMLElement;
  mapCanvas(): MapCanvas;
  mapQueue(): MapQueue;
  mapWrite(): MapWrite;
  noteLoading(): NoteLoading;
  presentation(): PresentationState | null;
  selection(): TopicSelection;
  render(): void;
  travel(redo: boolean): Promise<void>;
  /** The tabs of the trees: the summary a card shows in one, and what a tab does not let be typed. */
  treeProof(): TreeProofControl;
}

/** The fields that edit the map title, a card title or a card summary in place; their drafts outlive a repaint. */
export class CardTextEdit {
  /** The name being typed in place: the map title (id "") or a card title. It outlives a repaint. */
  inlineName: {
    target: "map" | "card";
    id: string;
    draft: string;
    fresh: boolean;
    created: boolean;
    /** For a new topic: the history step that made it. Esc in its name field takes exactly this step back. */
    createdStep?: TransactionEntry;
    /** Where the caret goes on the next focus (a click in the text puts it there); cleared by typing. */
    caret?: number | null;
  } | null = null;
  /** The card summary being typed in place. `original` is what the card showed when the edit opened (blank for a placeholder). */
  inlineSummary: {
    id: string;
    draft: string;
    original: string;
    caret?: number | null;
    /** The tab the text belongs to, fixed when the field opens: it is never saved to another tab or the original. */
    tab: ReturnType<TreeProofControl["tabSummary"]>;
  } | null = null;
  suspendInlineSummary: (() => void) | null = null;
  inlineSummaryInput: HTMLTextAreaElement | null = null;
  /** Ends the live in-place name field without saving (a repaint is about to replace it); the draft stays in `inlineName`. */
  suspendInlineName: (() => void) | null = null;
  inlineNameInput: HTMLInputElement | null = null;
  /** Ends the live name field as Enter (true) or Esc (false) would. */
  finishInlineName: ((save: boolean) => void) | null = null;
  /**
   * Keys typed after a new topic is asked for but before its name field exists (the note and Map.md are written first):
   * the text goes into the field when it is built, Enter or Esc ends it once the add has landed (V3.3 B29).
   */
  earlyName: { text: string; end: "save" | "cancel" | null } | null = null;
  /** B28-x: how long a name field may stay without focus or without being visible before it is closed like a blur. 300 ms covers the two focus calls of an add plus a repaint, yet is short enough that the next "+" click is not felt as dead. */
  private static readonly INLINE_NAME_FOCUS_GRACE_MS = 300;
  inlineNameGuardTimer: number | null = null;
  /** A pointer button is down (set from the document in onOpen): a repaint now would replace the pressed control before its click. */
  pointerHeld = false;
  renderWhenReleased = false;
  constructor(private readonly host: CardTextEditHost) {}
  private get map(): MapSession["map"] {
    return this.host.session().map;
  }
  private get notes(): MapSession["notes"] {
    return this.host.session().notes;
  }
  private get history(): MapSession["history"] {
    return this.host.session().history;
  }
  private get app(): App {
    return this.host.app();
  }
  private get canvasHold(): CanvasHold {
    return this.host.canvasHold();
  }
  private get chatPicture(): ChatPicture {
    return this.host.chatPicture();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get mapQueue(): MapQueue {
    return this.host.mapQueue();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get noteLoading(): NoteLoading {
    return this.host.noteLoading();
  }
  private get presentation(): PresentationState | null {
    return this.host.presentation();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get contentEl(): HTMLElement {
    return this.host.contentEl();
  }
  /**
   * Mod+Z / Mod+Shift+Z while this view is the active pane, wherever focus is inside it. A text field keeps its own
   * undo (the handler passes the key through), and IME composition is never touched.
   */
  /**
   * Undo while a just-made card's name field still holds the default name: the field has nothing of its own to undo, so the
   * key takes the whole card away (one step). Returns true when it did.
   */
  undoNewCardNow(target: unknown): boolean {
    const edit = this.inlineName;
    const field = (target as Element | null)?.closest?.(".vam-card-title-input");
    if (!field || edit?.target !== "card" || !edit.created || !this.history.canUndo) return false;
    if (edit.draft !== this.notes.get(edit.id)?.title) return false;
    this.suspendInlineName?.();
    this.inlineName = null;
    this.mapQueue.enqueue(() => this.host.travel(false));
    return true;
  }
  /**
   * A name field in place of a title. Enter or leaving the field saves, Esc drops what was typed; Enter while an input method is
   * composing only picks the text. A repaint suspends it (`suspendInlineName`) and the same field is built again from the draft.
   * `done` gets the typed text, or null for Esc.
   */
  createInlineNameInput(
    parent: HTMLElement,
    cls: string,
    label: string,
    done: (value: string | null) => void
  ): HTMLInputElement {
    const state = this.inlineName!;
    const input = parent.createEl("input", {
      cls,
      attr: { type: "text", dir: "auto", ...(label ? { "aria-label": label } : {}) }
    });
    input.value = state.draft;
    let live = true;
    const release = (): void => {
      live = false;
      this.suspendInlineName = null;
      this.finishInlineName = null;
    };
    this.suspendInlineName = () => {
      if (!live) return;
      state.draft = input.value;
      if (!state.fresh) state.caret = input.selectionStart;
      release();
    };
    const finish = (save: boolean): void => {
      if (!live) return;
      const value = input.value;
      release();
      this.inlineName = null;
      this.inlineNameInput = null;
      done(save ? value : null);
    };
    this.finishInlineName = finish;
    if (state.created && this.earlyName) {
      if (this.earlyName.text) {
        input.value = state.draft = this.earlyName.text;
        state.fresh = false;
        state.caret = undefined;
      }
      // From here on the keys go to the field itself.
      this.earlyName = null;
    }
    input.addEventListener("input", () => {
      state.draft = input.value;
      state.fresh = false;
      state.caret = undefined;
    });
    // Placing the caret by hand also ends "select everything on focus"; a repaint must not undo the click.
    input.addEventListener("mousedown", () => {
      state.fresh = false;
    });
    input.addEventListener("keydown", event => {
      // The field owns its keys: shortcuts, arrows and Delete must not reach the canvas.
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === "Enter") {
        event.preventDefault();
        finish(true);
      } else if (event.key === "Escape") {
        event.preventDefault();
        finish(false);
      }
    });
    input.addEventListener("blur", () => finish(true));
    this.inlineNameInput = input;
    return input;
  }
  /** Checked once, a grace period after the field is shown (never per frame): a field that is hidden or never got focus would keep `inlineName.created` set and block every later add. */
  private guardInlineNameFocus(input: HTMLInputElement): void {
    if (this.inlineNameGuardTimer !== null) window.clearTimeout(this.inlineNameGuardTimer);
    this.inlineNameGuardTimer = window.setTimeout(() => {
      this.inlineNameGuardTimer = null;
      if (this.closed || this.inlineNameInput !== input || !this.inlineName) return;
      const active = input.ownerDocument?.activeElement;
      const unfocused = active !== undefined && active !== input;
      const hidden = !input.isConnected || input.checkVisibility?.({ visibilityProperty: true }) === false;
      if (unfocused || hidden) this.finishInlineName?.(true);
    }, CardTextEdit.INLINE_NAME_FOCUS_GRACE_MS);
  }
  /** After a repaint: the live name field takes focus (all text selected the first time, so typing replaces the default). */
  focusInlineName(): void {
    const input = this.inlineNameInput;
    if (!input || !input.isConnected || !this.inlineName) return;
    this.guardInlineNameFocus(input);
    this.mapCanvas.restoringFocus = true;
    this.canvasHold.keepCanvasOnFieldRestore = true;
    try {
      input.focus({ preventScroll: true });
      // `fresh` lasts until the user types or clicks in the field: a repaint or the second focus after addNode
      // must not collapse the selection to the caret (F21).
      if (this.inlineName.fresh) input.select?.();
      else {
        const at = Math.min(this.inlineName.caret ?? input.value.length, input.value.length);
        input.setSelectionRange?.(at, at);
      }
    } finally {
      this.mapCanvas.restoringFocus = false;
      this.canvasHold.keepCanvasOnFieldRestore = false;
    }
  }
  /** After a repaint: the live summary field takes focus with the caret where the click was (or at the end). */
  focusInlineSummary(): void {
    const area = this.inlineSummaryInput;
    if (!area || !area.isConnected || !this.inlineSummary) return;
    this.mapCanvas.restoringFocus = true;
    this.canvasHold.keepCanvasOnFieldRestore = true;
    try {
      area.focus({ preventScroll: true });
      const at = Math.min(this.inlineSummary.caret ?? area.value.length, area.value.length);
      area.setSelectionRange?.(at, at);
      growSummaryInput(area);
    } finally {
      this.mapCanvas.restoringFocus = false;
      this.canvasHold.keepCanvasOnFieldRestore = false;
    }
  }
  /** The map title becomes a field; Enter saves, Esc leaves the name as it was. */
  startMapTitleEdit(): void {
    if (!this.map || this.inlineName || this.presentation) return;
    this.inlineName = { target: "map", id: "", draft: this.map.title, fresh: true, created: false };
    this.host.render();
  }
  /**
   * Names an edit field for assistive tech without `aria-label`: Obsidian turns every aria-label into a hover tooltip, and
   * on a field sitting right over the key hint it would cover the hint. A hidden label element carries the same text.
   */
  private nameEditField(card: HTMLElement, field: HTMLElement, id: string, label: string): void {
    const text = card.createSpan({ cls: "vam-sr-only", text: label });
    text.id = id;
    field.setAttr("aria-labelledby", id);
  }
  /** Esc in a new topic's name field: the step that made the topic is undone (as Undo would), so nothing is left behind. */
  private discardNewTopic(step: TransactionEntry, parentId: string | null): void {
    // The keyboard goes back to the parent card, so the next key (F2, arrows) still has somewhere to land.
    const handBackFocus = (): void => {
      if (!parentId) return;
      this.mapCanvas.focusNodeId = parentId;
      this.canvasHold.keepCanvasOnFieldRestore = true; // the repaint that hands focus back must not pan (consumed by render)
    };
    if (this.history.undoEntry !== step) {
      // Something else was recorded since the topic was made: it stays (no silent undo of another change).
      handBackFocus();
      this.host.render();
      return;
    }
    this.mapQueue.enqueue(async () => {
      await this.host.travel(false);
      // A conflict window may have come up instead of the undo: then the topic stays as it was.
      if (this.history.redoEntry !== step) return;
      // Undo parks the new note in Unassigned; the cancelled topic leaves no note behind (unless the note was written to meanwhile), and redo must not bring it back.
      this.history.dropRedo();
      for (const path of step.createdParkPaths?.() ?? []) {
        const file = this.app.vault.getAbstractFileByPath(path);
        // A note that got text since the card was made stays (parked in Unassigned): cancelling the card never trashes written text.
        if (file instanceof TFile && !(await this.mapWrite.noteHoldsText(path)))
          await this.app.fileManager.trashFile(file);
      }
      handBackFocus();
      this.host.render();
    });
  }
  /**
   * Queues the save of a field that just closed. When it fails, the field opens again with the typed text, unless the text
   * was stored or the user has moved on: another map, another field, or a mode that does not edit.
   */
  private saveTyped(
    node: MapNode,
    field: HTMLElement,
    save: () => Promise<unknown>,
    stored: () => boolean,
    reopen: () => void
  ): void {
    const mapId = this.map?.id;
    this.mapQueue.enqueue(async () => {
      try {
        await save();
      } catch (error) {
        const active = field.ownerDocument?.activeElement;
        if (
          this.map?.id === mapId &&
          this.map?.nodes.some(item => item.id === node.id) &&
          !stored() &&
          !this.inlineName &&
          !this.inlineSummary &&
          this.cardTextEditable() &&
          (active === field || !isEditableTarget(active))
        ) {
          reopen();
          this.renderAfterRelease();
        }
        throw error;
      }
    });
  }
  /** Draws the card title's field in place of the title text. */
  paintCardNameEdit(card: HTMLElement, node: MapNode, note: Note): HTMLInputElement {
    const edit = this.inlineName;
    const input = this.createInlineNameInput(card, "vam-card-title-input", "", value => {
      // Esc on a topic that this field's own add just made: the add is cancelled, so no card and no note are left.
      if (value === null && edit?.created && edit.createdStep) {
        this.discardNewTopic(edit.createdStep, node.parentId ?? null);
        return;
      }
      // A new topic left with a blank name (Enter or leaving, V3.3 P1.3) is cancelled the same way: no card, no note.
      if (value !== null && !value.trim() && edit?.created && edit.createdStep) {
        this.discardNewTopic(edit.createdStep, node.parentId ?? null);
        return;
      }
      // A title that would break the note is refused, not rewritten: the field stays open with the typed text and says why.
      const problem = titleProblemText(value ?? "");
      if (problem) {
        this.inlineName = {
          target: "card",
          id: node.id,
          draft: value ?? "",
          fresh: false,
          created: edit?.created ?? false,
          createdStep: edit?.createdStep,
          caret: null
        };
        new Notice(problem);
        this.renderAfterRelease();
        return;
      }
      const name = (value ?? "").trim();
      if (!name || name === note.title) this.renderAfterRelease();
      else
        this.saveTyped(
          node,
          input,
          () => this.mapWrite.noteChange(node, { title: name }),
          () => this.notes.get(node.id)?.title === name,
          () => {
            this.inlineName = {
              target: "card",
              id: node.id,
              draft: name,
              fresh: false,
              created: edit?.created ?? false,
              createdStep: edit?.createdStep,
              caret: null
            };
          }
        );
    });
    this.nameEditField(card, input, `vam-edit-label-${node.id}`, t("ui.rename_topic"));
    return input;
  }
  /** True while a card's title or summary may be typed in place: not presenting, not picking cards, not in a live AIM run. */
  cardTextEditable(): boolean {
    return (
      !this.closed && !this.noteLoading.notesLoading() && !this.presentation && !this.selection.state.multiSelectMode
    );
  }
  /** Asks for the user's answer to a card's question and writes it in the note. */
  askQuestion(node: MapNode, question: string): void {
    if (this.host.treeProof().plain.refuses([node.id])) return;
    new CardQuestionModal(this.app, question, answer => this.settleQuestion(node, question, answer)).open();
  }
  /**
   * Answers (or, with `null`, skips) a question on this card and on every other card that asks the same, as one undo step. The Detail stays
   * the AI's: a tick is no edit of the text, so the card keeps its trust level and the next research may still rewrite it
   * (`keepSettledQuestions` puts the answer back).
   */
  settleQuestion(node: MapNode, question: string, answer: string | null): void {
    const mapId = this.map?.id;
    this.mapQueue.enqueue(async () => {
      if (!this.map || this.map.id !== mapId) return;
      const same = this.map.nodes.filter(
        item => item.id !== node.id && questionForUser(item.id, this.notes.get(item.id)?.detail) === question
      );
      const cards = [node, ...same];
      if (this.host.treeProof().plain.refuses(cards.map(card => card.id))) return;
      const steps: Action[] = [];
      try {
        for (const card of cards) {
          const now = await this.mapWrite.readCard(card);
          const detail = settleQuestion(now.detail, question, answer);
          if (detail === now.detail) continue;
          await this.mapWrite.noteChange(
            card,
            { detail, detailAiHash: now.detailAiHash ?? "", aiDetail: "follow-up" },
            step => steps.push(step)
          );
        }
      } finally {
        if (steps.length) {
          this.history.push({
            undo: async scope => {
              for (const step of [...steps].reverse()) await step.undo(scope);
            },
            redo: async scope => {
              for (const step of steps) await step.redo(scope);
            }
          });
          this.mapWrite.updateHistoryButtons();
        }
      }
      new Notice(
        t(!steps.length ? "ui.card_question_gone" : answer ? "ui.card_question_answered" : "ui.card_question_skipped")
      );
    });
  }
  /** The caret offset inside `el`'s text at a screen point, or null when the browser cannot say. */
  private caretOffsetAt(el: Element, x: number, y: number): number | null {
    const doc = el.ownerDocument as
      | (Document & {
          caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
        })
      | null;
    if (!doc || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    try {
      const position = doc.caretPositionFromPoint?.(x, y);
      const node = position?.offsetNode;
      const offset = position?.offset ?? 0;
      if (!node || !el.contains(node)) return null;
      const measure = doc.createRange();
      measure.selectNodeContents(el);
      measure.setEnd(node, offset);
      return measure.toString().length;
    } catch {
      return null;
    }
  }
  /** The card title becomes a field in place (F2, a click on the title, the command). Enter or leaving saves, Esc cancels. */
  startCardTitleEdit(node: MapNode, at: { caret?: number | null; select?: boolean } = {}): void {
    const note = this.notes.get(node.id);
    // A tab shows the same tree: its titles are changed in the original.
    if (!note || !this.cardTextEditable() || this.inlineName || this.host.treeProof().plain.refuses([node.id])) return;
    // The field opens where the user is looking: a click's held tool-row pan must not move it away.
    this.canvasHold.clickPan?.stop();
    this.suspendInlineSummary?.();
    this.inlineSummary = null;
    this.inlineName = {
      target: "card",
      id: node.id,
      draft: note.title,
      fresh: !!at.select,
      created: false,
      caret: at.caret ?? null
    };
    this.host.render();
  }
  /** Repaints now, or, while a button is down, once the click that press makes is over (the pressed control must survive until then). */
  renderAfterRelease(): void {
    if (this.pointerHeld) this.renderWhenReleased = true;
    else this.host.render();
  }
  onPointerPress(down: boolean): void {
    this.pointerHeld = down;
    if (down || !this.renderWhenReleased) return;
    this.renderWhenReleased = false;
    window.setTimeout(() => {
      if (!this.closed && !this.pointerHeld) this.host.render();
    }, 0);
  }
  /** The card summary becomes a multi-line field in place, showing the whole text. Enter or leaving saves. */
  startCardSummaryEdit(node: MapNode, caret: number | null = null): void {
    const note = this.notes.get(node.id);
    if (!note || !this.cardTextEditable() || this.inlineSummary || this.inlineName) return;
    this.canvasHold.clickPan?.stop();
    const tab = this.host.treeProof().tabSummary(node);
    const original = tab?.text ?? (isPlaceholder(note.summary) ? "" : note.summary);
    this.inlineSummary = { id: node.id, draft: original, original, caret, tab };
    this.host.render();
  }
  /** Draws the card summary's field in place of the summary text. */
  paintCardSummaryEdit(card: HTMLElement, node: MapNode): HTMLTextAreaElement {
    const state = this.inlineSummary!;
    const area = card.createEl("textarea", {
      cls: "vam-card-summary-input",
      attr: { dir: "auto", rows: "1" }
    });
    this.nameEditField(card, area, `vam-edit-label-${node.id}`, t("ui.card_edit_summary_label"));
    area.value = state.draft;
    let live = true;
    const release = (): void => {
      live = false;
      this.suspendInlineSummary = null;
    };
    this.suspendInlineSummary = () => {
      if (!live) return;
      state.draft = area.value;
      state.caret = area.selectionStart;
      release();
    };
    const finish = (save: boolean, keepFocus = false): void => {
      if (!live) return;
      const value = area.value.trim();
      const { tab } = state;
      release();
      this.inlineSummary = null;
      this.inlineSummaryInput = null;
      // Enter or Esc hands the keyboard back to the card (leaving by click or Tab goes where the user went).
      if (keepFocus) {
        this.mapCanvas.focusNodeId = node.id;
        this.canvasHold.keepCanvasOnFieldRestore = true; // the repaint that hands focus back must not pan (consumed by render)
      }
      if (!save || value === state.original.trim()) this.renderAfterRelease();
      else
        this.saveTyped(
          node,
          area,
          async () => {
            // A tab's text is no map change: nothing else asks for the paint that takes the field away.
            if (tab) await tab.save(value).then(() => this.renderAfterRelease());
            else await this.mapWrite.noteChange(node, { summary: value, summaryTextHash: value ? SUMMARY_MANUAL : "" });
          },
          () => !tab && this.notes.get(node.id)?.summary === value,
          () => {
            this.inlineSummary = { ...state, draft: value };
          }
        );
    };
    area.addEventListener("input", () => {
      state.draft = area.value;
      state.caret = undefined;
      growSummaryInput(area);
    });
    area.addEventListener("keydown", event => {
      // The field owns its keys: shortcuts, arrows and Delete must not reach the canvas.
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        finish(true, true);
      } else if (event.key === "Escape") {
        event.preventDefault();
        finish(false, true);
      }
    });
    area.addEventListener("blur", () => finish(true));
    this.inlineSummaryInput = area;
    return area;
  }
  /**
   * A plain click on a card (no drag, no modifier): a click on the summary text turns it into a field. The title is not
   * edited by a click (a click selects the card); double-click, Enter or F2 edits it.
   * The point is checked against the boxes because enableDrag captures the pointer, so the target is often the card.
   * The add-summary line (faint, shown while the card is selected) only counts when the card was already selected
   * before this press. Returns true when an editor opened.
   */
  openCardTextEditor(
    point: { target: EventTarget | null; clientX: number; clientY: number },
    card: HTMLElement,
    node: MapNode,
    wasSelected: boolean
  ): boolean {
    // Zoomed out only the title is drawn: the hidden summary under it is not what was clicked.
    if (!this.cardTextEditable() || !this.notes.has(node.id) || this.mapCanvas.zoomTier === "overview") return false;
    const target = point.target as Element | null;
    if (target?.closest?.("button, input, textarea")) return false;
    const hit = (el: HTMLElement | null): boolean => {
      if (!el || !el.isConnected) return false;
      if (target === el || el.contains?.(target)) return true;
      if (!Number.isFinite(point.clientX) || !Number.isFinite(point.clientY)) return false;
      const box = el.getBoundingClientRect();
      return (
        point.clientX >= box.left &&
        point.clientX <= box.right &&
        point.clientY >= box.top &&
        point.clientY <= box.bottom
      );
    };
    // Looked up now, not when the card was drawn: a refresh can swap the summary line for the add-summary line.
    const summary = card.querySelector<HTMLElement>(".vam-card-summary.is-inline-editable");
    const add = wasSelected ? card.querySelector<HTMLElement>(".vam-card-summary-add") : null;
    if (summary && hit(summary)) {
      this.startCardSummaryEdit(node, this.caretOffsetAt(summary, point.clientX, point.clientY));
    } else if (add && hit(add)) {
      this.startCardSummaryEdit(node, 0);
    } else return false;
    // Opening a card's text is choosing that card: the editor's repaint can hand focus back to a picture (which selects it
    // again), so the picture ends here, after the repaint.
    this.chatPicture.clearChatImage();
    return true;
  }
  /**
   * Until the new topic's name field is built, typed characters (and Backspace) are held for it instead of reaching the
   * canvas; Enter or Esc is kept and applied once the add has landed. Composing keys, shortcuts and keys typed into another
   * field pass through. Returns the release, which also applies a held Enter or Esc.
   */
  holdEarlyNameKeys(): (() => void) | null {
    const win = this.contentEl.win as Window | undefined;
    if (!win) return null;
    const early: { text: string; end: "save" | "cancel" | null } = { text: "", end: null };
    this.earlyName = early;
    const hold = (event: KeyboardEvent): void => {
      if (this.earlyName !== early || early.end || event.isComposing || event.ctrlKey || event.metaKey || event.altKey)
        return;
      if ((event.target as Element | null)?.closest?.("input, textarea, select, [contenteditable=true]")) return;
      if (event.key === "Enter") early.end = "save";
      else if (event.key === "Escape") early.end = "cancel";
      else if (event.key === "Backspace") early.text = [...early.text].slice(0, -1).join("");
      else if ([...event.key].length === 1) early.text += event.key;
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    win.addEventListener("keydown", hold, true);
    return () => {
      win.removeEventListener("keydown", hold, true);
      if (this.earlyName === early) this.earlyName = null;
      if (early.end && this.inlineName?.created && this.inlineName.createdStep)
        this.finishInlineName?.(early.end === "save");
    };
  }
}
