import { Modal, type App } from "obsidian";
import {
  isOpen,
  isUnread,
  partsOf,
  standsTwice,
  type CheckAction,
  type CheckItem,
  type CheckState
} from "../../core/note-check";
import { asRead } from "../../core/steps/research-proof/outcome";
import { t } from "../../i18n";
import { actionStatus, modalActions } from "../../ui/modals/action-bar";
import type { CheckPress, NoteCheck, NoteChecks } from "./note-check-run";
import type { Action } from "./session/map-session";

/** The cards of one check of several, as the window lists them. */
export interface ManyCards {
  /** All of them. */
  ids: readonly string[];
  /** With something to look at, the most first. */
  look: readonly ManyCard[];
  /** Nothing to look at: one line for all of them. */
  fine: readonly ManyCard[];
  /** Not through. */
  left: readonly ManyCard[];
  words: string;
  hasRest: boolean;
}
interface ManyCard {
  id: string;
  title: string;
  open: number;
  /** It has a result to show. */
  shown: boolean;
  /** Not compared to its end. */
  waits: boolean;
  /** What became of it, when nothing of it is to look at. */
  note: string;
}
export interface ManyChecked {
  cards(): ManyCards;
  /** Goes on with the cards that are not through. */
  rest(): void;
}
export interface NoteCheckActions {
  /** Several cards were checked with one press: the window has them all. */
  many?: ManyChecked;
  /** What became of the check, in one sentence. */
  words(check: NoteCheck): string;
  hasRest(check: NoteCheck): boolean;
  /** Goes on with the sentences nobody compared. */
  rest(): void;
  press: CheckPress;
  /** The newest undo step of the map. */
  newest(): Action | undefined;
  undo(step: Action, then: () => Promise<void>): void;
  /** Opens the note at a sentence. `id`: the card that is shown. */
  show(sentence: string, id: string): void;
}
const KINDS = ["different", "disputed", "unfound"] as const satisfies readonly CheckState[];
const WHY = {
  silent: "ui.note_check_why_silent",
  unread: "ui.note_check_why_unread",
  too_long: "ui.note_check_why_page_long",
  card_unread: "ui.note_check_why_card_unread",
  unproved: "ui.note_check_why_unproved"
} as const;
/** Why a press changed nothing. */
const REFUSED = {
  edited: "ui.note_check_press_edited",
  code: "ui.note_check_press_code",
  failed: "ui.note_check_press_failed"
} as const;
const PARTS = [1, 2, 3] as const;

/**
 * 核對結果: the text with a line under every sentence that was compared, and beside it the ones to look at, each with what the page says.
 * Nothing is changed but by its own button, at once and as one undo step.
 */
export class NoteCheckModal extends Modal {
  private status: HTMLElement | null = null;
  private foot: HTMLElement | null = null;
  private unwatch: (() => void) | null = null;
  /** What was pressed here, the newest last, each with the card it changed. */
  private readonly steps: { step: Action; of: string }[] = [];
  private busy = false;
  /** A button here changes the text. */
  private changes = false;
  constructor(
    app: App,
    private readonly checks: NoteChecks,
    private id: string,
    private readonly actions: NoteCheckActions
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("vam-check-modal");
    if (this.actions.many) this.modalEl.addClass("has-cards");
    this.contentEl.addClass("vam-check");
    this.foot = modalActions(this);
    this.status = actionStatus(this.foot);
    this.unwatch = this.checks.watch(check => {
      if (this.busy) return;
      if (check.card.id === this.id || this.actions.many?.cards().ids.includes(check.card.id)) this.draw();
    });
    this.look(this.id);
  }
  /** Shows a card; its note may have changed since the check. */
  private look(id: string, press = false): void {
    this.id = id;
    this.checks.look(id);
    void this.checks.refresh(id).then(() => {
      if (this.id !== id) return;
      this.draw();
      if (!press) return;
      for (const el of Array.from(
        this.contentEl.querySelectorAll(".vam-check-text, .vam-check-list, .vam-check-cards")
      ))
        el.scrollTop = 0;
      this.contentEl.querySelector<HTMLElement>('.vam-check-cards [aria-current="true"]')?.focus();
    });
  }
  onClose(): void {
    this.unwatch?.();
    this.unwatch = null;
    this.contentEl.empty();
  }

  /** `focus`: the item whose place in the list the keyboard was on. */
  private draw(focus?: string): void {
    const check = this.checks.of(this.id);
    if (!this.unwatch || !check) return;
    // Goes on with the rest: its line on the map says so, and opens this again.
    if (check.running) return this.close();
    const { contentEl } = this;
    const scrolled = (): HTMLElement[] => [
      contentEl,
      ...Array.from(contentEl.querySelectorAll<HTMLElement>(".vam-check-text, .vam-check-list"))
    ];
    const at = scrolled().map(el => el.scrollTop);
    this.titleEl.setText(t("ui.note_check_title_0", check.card.title));
    contentEl.empty();
    this.changes = false;
    const many = this.actions.many?.cards();
    const head = contentEl.createDiv("vam-check-head");
    head.createDiv({ text: many?.words ?? this.actions.words(check) });
    if (many && (check.why || check.gone)) head.createDiv({ cls: "vam-check-why", text: this.actions.words(check) });
    if (check.part) head.createDiv({ cls: "vam-check-why", text: t("ui.note_check_part_only") });
    if (check.locked) head.createDiv({ cls: "vam-check-warn", text: lockedWords(check) });
    if (!check.items.length && !check.left.length && !check.why) head.createDiv({ text: t("ui.note_check_nothing") });
    const body = contentEl.createDiv("vam-check-body");
    if (many) this.cards(body.createDiv("vam-check-cards"), many);
    const left = body.createDiv("vam-check-text");
    this.text(left, check);
    this.list(body.createDiv("vam-check-list"), check);
    this.drawFoot(check);
    scrolled().forEach((el, i) => (el.scrollTop = at[i] ?? 0));
    if (focus) this.refocus(check, focus);
  }
  /** After a press its button is gone: the keyboard goes on at the next sentence to look at. */
  private refocus(check: NoteCheck, id: string): void {
    const at = check.items.findIndex(item => item.id === id);
    const order = [...check.items.slice(at), ...check.items.slice(0, Math.max(at, 0))];
    const next = order.find(isOpen);
    const row = next && this.contentEl.querySelector<HTMLElement>(`[data-check="${CSS.escape(next.id)}"]`);
    const button = row?.querySelector<HTMLElement>("button") ?? this.foot?.querySelector<HTMLElement>("button");
    button?.focus({ preventScroll: false });
  }

  // ---- the cards --------------------------------------------------------------------------------------------------

  private finesOpen = false;
  private cards(parent: HTMLElement, { look, fine, left }: ManyCards): void {
    const row = (into: HTMLElement, card: ManyCard, note: string): void => {
      if (!card.shown) {
        const el = into.createDiv("vam-check-card");
        el.createSpan({ text: card.title, attr: { dir: "auto" } });
        el.createEl("small", { text: note });
        return;
      }
      const el = into.createEl("button", { cls: "vam-check-card", attr: { type: "button" } });
      if (card.id === this.id) el.setAttr("aria-current", "true");
      el.createSpan({ text: card.title, attr: { dir: "auto" } });
      if (note) el.createEl("small", { text: note });
      el.addEventListener("click", () => this.look(card.id, true));
    };
    for (const card of look)
      row(parent, card, t(card.waits ? "ui.note_check_many_open_part_0" : "ui.note_check_many_open_0", card.open));
    for (const card of left) row(parent, card, card.note);
    if (!fine.length) return;
    const more = parent.createEl("details");
    more.open = this.finesOpen || fine.some(card => card.id === this.id);
    more.addEventListener("toggle", () => (this.finesOpen = more.open));
    const rest = look.length || left.length;
    more.createEl("summary", {
      text: t(rest ? "ui.note_check_many_fine_other_0" : "ui.note_check_many_fine_0", fine.length)
    });
    for (const card of fine) row(more, card, "");
  }

  // ---- the text ---------------------------------------------------------------------------------------------------

  private text(parent: HTMLElement, check: NoteCheck): void {
    parent.createEl("h3", { text: t("ui.note_check_text") });
    const parts = partsOf(check.texts);
    for (const part of PARTS) {
      const box = parent.createDiv("vam-check-part");
      for (const line of parts[part - 1].split("\n")) this.line(box, line, part, check);
      if (!box.childElementCount) box.remove();
    }
  }
  private line(box: HTMLElement, line: string, part: 1 | 2 | 3, check: NoteCheck): void {
    if (!line.trim() || /^\s*(?:\|\s*)?(?::?-+:?\s*\|\s*)+:?-*:?\s*$/.test(line)) return;
    const lead =
      /^\s*(#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?|>\s*(?:\[![^\]]*\][+-]?\s*)?)+/.exec(line)?.[0] ?? "";
    const heading = /^\s*#/.test(line);
    const el = box.createDiv({ cls: heading ? "vam-check-heading" : "vam-check-para", attr: { dir: "auto" } });
    if (/[-*+]\s|(?<!\d)\d+[.)]\s/.test(lead) && !heading) el.addClass("is-item");
    const shown = (text: string): string =>
      /^\s*\|/.test(line)
        ? text.replace(/^\s*\||\|\s*$/g, "").replace(/(?:(?<!\s)\s+)?\|\s*/g, "\u3000")
        : asReadIn(text);
    // Where each compared sentence stands in this line, in order; one inside another is left to the longer one.
    const spans = check.items
      .filter(item => item.done !== "edited")
      .flatMap(item =>
        item.places
          .filter(place => place.part === part)
          .flatMap(place => {
            const words = item.done === "changed" && place.fix !== undefined ? place.fix : place.raw;
            const from = line.indexOf(words);
            return from < 0 ? [] : [{ from, to: from + words.length, item }];
          })
      )
      .sort((a, b) => a.from - b.from || b.to - a.to);
    // Only some sentences were picked: the others are not shown.
    if (check.part && !spans.length) return el.remove();
    let at = lead.length;
    for (const { from, to, item } of spans) {
      if (to <= at) continue;
      const start = Math.max(from, at);
      if (!check.part) el.appendText(shown(line.slice(at, start)));
      else if (at > lead.length) el.appendText(" ");
      this.sentence(el, shown(line.slice(start, to)), item);
      at = to;
    }
    if (!check.part) el.appendText(shown(line.slice(at)));
  }
  private sentence(parent: HTMLElement, text: string, item: CheckItem): void {
    const state = item.done === "changed" ? "match" : item.state;
    const mark = parent.createSpan({ cls: "vam-check-mark", text });
    mark.dataset.state = state;
    const kind = t(`ui.note_check_kind_${state}`);
    mark.title = kind;
    // The colour and the shape of the line say it to the eye only.
    mark.createSpan({ cls: "vam-sr-only", text: ` (${kind}) ` });
    if (!isOpen(item)) return;
    mark.addClass("is-open");
    mark.setAttrs({ role: "button", tabindex: "0" });
    const go = (): void => {
      const row = this.contentEl.querySelector<HTMLElement>(`[data-check="${CSS.escape(item.id)}"]`);
      row?.scrollIntoView({ block: "center" });
      row?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    };
    mark.addEventListener("click", go);
    mark.addEventListener("keydown", event => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      go();
    });
  }

  // ---- the list ---------------------------------------------------------------------------------------------------

  private list(parent: HTMLElement, check: NoteCheck): void {
    const head = (el: HTMLElement, state: CheckState | "left", count: number): void => {
      el.dataset.state = state;
      el.setText(t("ui.note_check_count_0_1", t(`ui.note_check_kind_${state}`), count));
    };
    for (const state of KINDS) {
      const items = check.items.filter(item => item.state === state && item.done !== "edited");
      if (!items.length) continue;
      const group = parent.createDiv("vam-check-group");
      head(group.createEl("h3", { cls: "vam-check-kind" }), state, items.length);
      for (const item of items) this.row(group, check, item);
    }
    this.oldMarks(parent, check);
    const closed = (state: "match" | "own" | "left", texts: readonly string[], note?: string): void => {
      const edited = state === "left" ? check.items.filter(item => item.done === "edited") : [];
      if (!texts.length && !edited.length) return;
      const more = parent.createEl("details", { cls: "vam-check-group" });
      // The user waits for these: they are not behind a click.
      more.open = edited.length > 0;
      head(more.createEl("summary", { cls: "vam-check-kind" }), state, texts.length + edited.length);
      if (note) more.createDiv({ cls: "vam-check-why", text: note });
      const list = more.createEl("ul");
      const line = (text: string): HTMLElement => list.createEl("li", { text: asReadIn(text), attr: { dir: "auto" } });
      for (const { text } of edited)
        line(text).createDiv({ cls: "vam-check-why", text: t("ui.note_check_edited"), attr: { dir: "auto" } });
      for (const text of texts) line(text);
    };
    const of = (state: CheckState): string[] =>
      check.items.filter(item => item.state === state && item.done !== "edited").map(item => item.text);
    closed("match", of("match"));
    closed("own", of("own"), t("ui.note_check_kind_own_note"));
    closed(
      "left",
      check.left.map(item => item.text)
    );
  }
  /** Sentences an earlier proofread marked and this check found: one button takes the marks away. */
  private oldMarks(parent: HTMLElement, check: NoteCheck): void {
    const items = check.items.filter(
      item => item.state === "match" && item.marked && !item.done && this.checks.can(check, item, "unmark")
    );
    if (!items.length) return;
    const row = parent.createDiv("vam-check-group vam-check-row");
    row.createDiv({ text: t("ui.note_check_unmark_note_0", items.length) });
    this.button(row.createDiv("vam-check-buttons"), check, "ui.note_check_unmark", items, "unmark");
  }
  private row(parent: HTMLElement, check: NoteCheck, item: CheckItem): void {
    const row = parent.createDiv("vam-check-row");
    row.dataset.check = item.id;
    row.createDiv({ cls: "vam-check-said", text: asReadIn(item.text), attr: { dir: "auto" } });
    if (item.state === "unfound") {
      // The page it cites was not read, whatever the search came to after it.
      if (!item.searched || isUnread(item))
        row.createDiv({
          cls: "vam-check-why",
          text: t(
            item.why === "card_unread" && check.card.plain ? "ui.note_check_why_note_unread" : WHY[item.why ?? "silent"]
          )
        });
      if (item.searched) row.createDiv({ cls: "vam-check-why", text: t("ui.note_check_why_searched") });
    }
    if (item.says)
      row.createDiv({
        text: t(item.state === "disputed" ? "ui.note_check_pages_say_0" : "ui.note_check_page_says_0", item.says),
        attr: { dir: "auto" }
      });
    this.pages(row, item);
    if (item.done && item.done !== "edited") {
      row.createDiv({ cls: "vam-check-did", text: t(`ui.note_check_did_${item.done}`) });
      return;
    }
    this.buttons(row, check, item);
  }
  private pages(row: HTMLElement, item: CheckItem): void {
    for (const { url, href, quote } of item.pages) {
      const page = row.createDiv("vam-check-page");
      page.createEl("q", { text: quote.replace(/\s+/g, " "), attr: { dir: "auto" } });
      page.createEl("a", {
        text: `${hostOf(url)} ↗`,
        attr: { href, target: "_blank", rel: "noopener noreferrer" }
      });
    }
    if (item.pages.length && item.notCited) row.createDiv({ cls: "vam-check-why", text: t("ui.note_check_not_cited") });
  }
  private buttons(row: HTMLElement, check: NoteCheck, item: CheckItem): void {
    const can = (action: CheckAction): boolean => this.checks.can(check, item, action);
    const fix = item.state !== "unfound" && can("fix");
    const twice = standsTwice(item, check.texts);
    if (fix)
      for (const place of new Map(item.places.map(place => [place.core, place])).values())
        row.createDiv({
          cls: "vam-check-new",
          text: t("ui.note_check_becomes_0", asReadIn(place.fix!)),
          attr: { dir: "auto" }
        });
    if (twice) row.createDiv({ cls: "vam-check-why", text: t("ui.note_check_twice") });
    const buttons = row.createDiv("vam-check-buttons");
    const press = (key: Parameters<NoteCheckModal["button"]>[2], action: CheckAction): void =>
      void this.button(buttons, check, key, [item], action);
    if (fix) press(item.state === "disputed" ? "ui.note_check_both" : "ui.note_check_fix", "fix");
    const mark = item.state === "unfound" && !item.marked && can("mark");
    const remove = item.state === "unfound" && can("remove");
    if (mark) press(isUnread(item) ? "ui.note_check_mark_unread" : "ui.note_check_mark", "mark");
    if (remove) press("ui.note_check_remove", "remove");
    buttons
      .createEl("button", { text: t("ui.note_check_keep"), attr: { type: "button" } })
      .addEventListener("click", () => {
        // Drawn here, with the keyboard on the next one; a press that is still being written stays one.
        const writing = this.busy;
        this.busy = true;
        this.checks.keep(this.id, [item.id]);
        this.busy = writing;
        this.draw(item.id);
      });
    // Nothing here can put it right: the note can.
    if (fix || (mark && remove)) {
      const places = new Set(item.places.map(place => place.part)).size;
      if (places > 1) buttons.createSpan({ cls: "vam-check-why", text: t("ui.note_check_places_0", places) });
      if (fix || !twice) return;
    }
    buttons
      .createEl("button", { text: t("ui.trust_left_show"), attr: { type: "button" } })
      .addEventListener("click", () => {
        this.close();
        this.actions.show(item.places[0].raw, this.id);
      });
  }
  private button(
    parent: HTMLElement,
    check: NoteCheck,
    key:
      | "ui.note_check_fix"
      | "ui.note_check_both"
      | "ui.note_check_mark"
      | "ui.note_check_mark_unread"
      | "ui.note_check_remove"
      | "ui.note_check_unmark"
      | "ui.note_check_fix_all"
      | "ui.note_check_fix_all_card"
      | "ui.note_check_fix_some_0",
    items: readonly CheckItem[],
    action: CheckAction
  ): HTMLButtonElement {
    const el = parent.createEl("button", { text: t(key, items.length), attr: { type: "button" } });
    el.disabled = check.locked;
    this.changes = true;
    if (check.locked) el.title = lockedWords(check);
    el.addEventListener("click", () => void this.press(items, action));
    return el;
  }
  private async press(items: readonly CheckItem[], action: CheckAction): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const before = this.actions.newest();
    const { id } = this;
    let answer: Awaited<ReturnType<NoteChecks["press"]>> = "failed";
    try {
      answer = await this.checks.press(
        id,
        items.map(item => item.id),
        action,
        this.actions.press
      );
    } finally {
      this.busy = false;
    }
    const step = this.actions.newest();
    if (answer === "written" && step && step !== before) this.steps.push({ step, of: id });
    this.draw(items[0]?.id);
    const said = this.checks.of(id);
    this.status?.setText(
      answer === "written"
        ? ""
        : answer === "locked" && said
          ? lockedWords(said)
          : t(REFUSED[answer === "edited" || answer === "code" ? answer : "failed"])
    );
  }

  // ---- the bar below ----------------------------------------------------------------------------------------------

  private drawFoot(check: NoteCheck): void {
    const { foot, status } = this;
    if (!foot || !status) return;
    foot.empty();
    foot.append(status);
    status.setText("");
    // Only while nothing else was done since; after an undo the press before it can go too.
    const last = this.steps.at(-1);
    if (last && this.actions.newest() === last.step)
      foot.createEl("button", { text: t("ui.undo"), attr: { type: "button" } }).addEventListener("click", () => {
        this.steps.pop();
        this.actions.undo(last.step, async () => {
          // The user sees what comes back, also when another card is shown now.
          this.id = last.of;
          await this.checks.refresh(this.id);
          this.draw();
        });
      });
    const { many } = this.actions;
    if (many ? many.cards().hasRest : this.actions.hasRest(check))
      foot
        .createEl("button", { text: t("ui.note_check_rest"), attr: { type: "button" } })
        .addEventListener("click", () => {
          this.close();
          (many ?? this.actions).rest();
        });
    const wrong = check.items.filter(item => item.state === "different" && isOpen(item));
    const ready = wrong.filter(item => this.checks.can(check, item, "fix"));
    if (ready.length > 1) {
      const all = ready.length === wrong.length;
      const every = many ? "ui.note_check_fix_all_card" : "ui.note_check_fix_all";
      this.button(foot, check, all ? every : "ui.note_check_fix_some_0", ready, "fix").addClass("mod-cta");
    }
    if (!check.locked && (this.changes || last)) status.setText(t("ui.note_check_undo_hint"));
  }
}

const lockedWords = ({ card }: NoteCheck): string =>
  t(card.plain ? "ui.note_check_locked_note" : "ui.note_check_locked");
/** A piece of a line as the reader sees it; the space at its ends stays. */
function asReadIn(text: string): string {
  const [, before, , after] = /^(\s*)([\s\S]*\S|)(\s*)$/.exec(text)!;
  return `${before}${asRead(text)}${after}`;
}
const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};
