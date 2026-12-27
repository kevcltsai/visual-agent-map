import { setIcon } from "obsidian";
import { t, type TranslationKey } from "../../i18n";
import { helpFigure } from "./map-help-figures";
import {
  HELP_BASICS,
  HELP_PAGES,
  HELP_PLACES,
  helpSnippet,
  helpText,
  searchHelp,
  type HelpHit,
  type HelpPage,
  type HelpPageId
} from "./map-help-pages";

type Shown = "home" | "here" | "all" | HelpPageId;
interface Host {
  /** The canvas, to see which marks are on it now. */
  canvas(): HTMLElement | null;
  /** The marks of a card. */
  legend(box: HTMLElement): void;
  openTrust(): void;
  /** Puts a sentence in the message field of the AI chat, `slot` selected; sends nothing. */
  say(text: string, slot: string): void;
  /** What is shown was drawn; `basics`: it is the page that holds the basics. */
  drawn(page: HTMLElement, basics: boolean): void;
}
/** Where the basics (HELP_BASICS) stand. */
const BASICS_ON: Shown = "all";

/**
 * What stands in the open 說明: the search on top; below it the two ways in, one of them opened, one page, or what the search found.
 * It keeps its place, the words typed and how far it was scrolled when the map is drawn anew.
 */
export class MapHelpPanel {
  private shown: Shown = "home";
  /** Where 「返回」 goes. */
  private trail: { shown: Shown; scroll: number; query: string }[] = [];
  private query = "";
  private scroll = 0;
  private input: HTMLInputElement | null = null;
  private body: HTMLElement | null = null;
  private back: HTMLElement | null = null;
  /** The field has the focus, or had it when the map was drawn anew. */
  private typing = false;

  constructor(private readonly host: Host) {}

  /** Closed by the user: the next time starts at the first level. */
  reset(): void {
    this.shown = "home";
    this.trail = [];
    this.query = "";
    this.scroll = 0;
    this.typing = false;
  }
  /** Opens where the basics are, one step from the first level. */
  showBasics(): void {
    this.reset();
    this.trail = [{ shown: "home", scroll: 0, query: "" }];
    this.shown = BASICS_ON;
  }
  focus(): void {
    this.input?.focus({ preventScroll: true });
  }
  /**
   * After the map was drawn anew: the panel stood before the cards and lines did, so the marks now on it are named here; the field that
   * had the focus has it back, with the caret where it was.
   */
  private settle(old: HTMLInputElement | null): void {
    const { input } = this;
    if (!input?.isConnected || old === input) return;
    if ((this.shown === "here" || this.shown === "all") && !this.query.trim()) this.draw(this.scroll);
    if (!old || !this.typing) return;
    input.focus({ preventScroll: true });
    if (old.selectionStart !== null) input.setSelectionRange(old.selectionStart, old.selectionEnd);
  }
  /** Esc: first empties the search, then goes one step back; false when there is nothing left but to close. */
  stepBack(): boolean {
    if (this.query) {
      this.query = "";
      if (this.input) this.input.value = "";
      this.draw();
      this.focus();
      return true;
    }
    if (this.shown === "home") return false;
    this.goBack();
    return true;
  }

  mount(head: HTMLElement, root: HTMLElement): void {
    this.back = head.createEl("button", {
      cls: "vam-maphelp-back",
      text: `‹ ${t("ui.maphelp_back")}`,
      attr: { type: "button" }
    });
    head.prepend(this.back);
    this.back.addEventListener("click", event => {
      event.stopPropagation();
      this.goBack();
    });
    const input = root.createEl("input", {
      cls: "vam-maphelp-search",
      attr: {
        type: "search",
        placeholder: t("ui.maphelp_search"),
        spellcheck: "false"
      }
    });
    input.value = this.query;
    input.addEventListener("input", () => {
      this.query = input.value;
      this.scroll = 0;
      this.draw();
    });
    // Enter opens the first hit; not the Enter that ends a word of a Chinese input method.
    input.addEventListener("keydown", event => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      const [first] = searchHelp(this.query);
      if (first) this.follow(first);
    });
    input.addEventListener("focus", () => (this.typing = true));
    // Taken away with the map, it is not left: only a field that still stands has lost the focus.
    input.addEventListener("blur", () => void Promise.resolve().then(() => input.isConnected && (this.typing = false)));
    const old = this.input;
    this.input = input;
    void Promise.resolve().then(() => this.settle(old));
    const body = (this.body = root.createDiv("vam-maphelp-body"));
    body.addEventListener("scroll", () => (this.scroll = body.scrollTop));
    this.draw(this.scroll);
  }

  private goBack(): void {
    const last = this.trail.pop() ?? { shown: "home" as const, scroll: 0, query: "" };
    this.shown = last.shown;
    this.query = last.query; // Back from a page that a search opened: its results again.
    if (this.input) this.input.value = last.query;
    this.draw(last.scroll);
    this.focus();
    if (last.query) this.input?.select(); // Typing starts a new search instead of adding to the old words.
  }
  private go(shown: Shown, block: number | null = null): void {
    this.trail.push({ shown: this.shown, scroll: this.scroll, query: this.query });
    this.query = "";
    if (this.input) this.input.value = "";
    this.shown = shown;
    this.draw();
    const found = block === null ? null : this.body?.querySelector<HTMLElement>(`[data-block="${block}"]`);
    found?.closest("details")?.setAttribute("open", "");
    if (block) found?.addClass("vam-maphelp-found");
    found?.scrollIntoView({ block: "center" });
    // The eye goes to the answer first, so the keyboard does too; without one, to the way back.
    if (block) found?.setAttribute("tabindex", "-1");
    (block && found ? found : this.back)?.focus({ preventScroll: true });
  }
  private follow(hit: HelpHit): void {
    if (hit.id === "trust") return this.host.openTrust();
    this.go(hit.id === "depth" ? "here" : hit.id, hit.block);
  }

  private draw(scroll = 0): void {
    const { body } = this;
    if (!body) return;
    body.empty();
    const searching = !!this.query.trim();
    const first = searching || this.shown === "home";
    this.back?.toggleClass("is-hidden", first);
    this.back?.parentElement?.toggleClass("is-deeper", !first);
    if (searching) this.drawHits(body);
    else if (this.shown === "home") this.drawHome(body);
    else if (this.shown === "here") this.drawHere(body);
    else if (this.shown === "all") this.drawAll(body);
    else
      this.drawPage(
        body,
        HELP_PAGES.find(page => page.id === this.shown)!
      );
    this.host.drawn(body, !searching && this.shown === BASICS_ON);
    body.scrollTop = this.scroll = scroll;
  }
  private row(box: HTMLElement, text: string, open: () => void, under = ""): void {
    const row = box.createEl("button", { cls: "vam-maphelp-row", attr: { type: "button" } });
    const words = row.createSpan("vam-maphelp-row-words");
    words.createSpan({ text });
    if (under) words.createSpan({ cls: "vam-maphelp-row-under", text: under });
    row.createSpan({ cls: "vam-maphelp-row-go", text: "›", attr: { "aria-hidden": "true" } });
    row.addEventListener("click", event => {
      event.stopPropagation();
      // The panel grows upward: the second press of a double click falls on a row of the list that just opened.
      if (event.detail > 1) return;
      open();
    });
  }
  /** The first level: two ways in, nothing else. */
  private drawHome(body: HTMLElement): void {
    this.row(body, t("ui.maphelp_here"), () => this.go("here"));
    this.row(body, t("ui.maphelp_all"), () => this.go("all"));
  }
  /** Its mark can be seen: 逐層看 keeps the map's own lines and cards in place, unseen (level-originals.ts). */
  private onMap(page: HelpPage): boolean {
    const marks = page.mark ? this.host.canvas()?.querySelectorAll(page.mark) : undefined;
    return Array.from(marks ?? []).some(mark => !mark.closest(".has-levels .is-in-levels"));
  }
  private rows(box: HTMLElement, pages: readonly HelpPage[]): void {
    for (const page of pages) this.row(box, t(page.title), () => this.go(page.id));
  }
  /** What stands on this map now: the legend, then a page for each mark on it. */
  private drawHere(body: HTMLElement): void {
    body.createDiv({ cls: "vam-maphelp-title", text: t("ui.maphelp_here") });
    const box = body.createDiv("vam-maphelp-section");
    this.host.legend(box);
    this.rows(
      box,
      HELP_PAGES.filter(page => this.onMap(page))
    );
  }
  /** Every other page, in the group of the question it answers: the basics, how to do something, what a thing is. */
  private drawAll(body: HTMLElement): void {
    body.createDiv({ cls: "vam-maphelp-title", text: t("ui.maphelp_all") });
    const group = (title: TranslationKey, pages: readonly HelpPage[]): void => {
      if (!pages.length) return;
      const box = body.createDiv("vam-maphelp-section");
      box.createDiv({ cls: "vam-maphelp-section-title", text: t(title) });
      this.rows(box, pages);
    };
    const basic = (page: HelpPage): boolean => HELP_BASICS.includes(page.id);
    group(
      "ui.maphelp_basics",
      HELP_BASICS.map(id => HELP_PAGES.find(page => page.id === id)!)
    );
    group(
      "ui.maphelp_how",
      HELP_PAGES.filter(page => !page.mark && !basic(page))
    );
    group(
      "ui.maphelp_what",
      HELP_PAGES.filter(page => page.mark && !basic(page) && !this.onMap(page))
    );
  }
  private drawHits(body: HTMLElement): void {
    const hits = searchHelp(this.query);
    if (!hits.length) {
      body.createDiv({
        cls: "vam-maphelp-none",
        text: t("ui.maphelp_none_0", this.query.trim()),
        attr: { role: "status" }
      });
      for (const page of HELP_PAGES) this.row(body, t(page.title), () => this.go(page.id));
      return;
    }
    for (const hit of hits) {
      const page = HELP_PAGES.find(item => item.id === hit.id);
      const title = page?.title ?? HELP_PLACES.find(item => item.id === hit.id)!.title;
      this.row(body, t(title), () => this.follow(hit), page ? helpSnippet(page, hit.block) : "");
    }
  }
  private drawPage(body: HTMLElement, page: HelpPage): void {
    body.createDiv({ cls: "vam-maphelp-title", text: t(page.title) });
    let box = body;
    page.blocks.forEach((block, i) => {
      if (block.kind === "more") {
        const more = body.createEl("details", { cls: "vam-maphelp-more" });
        more.createEl("summary", { text: t(block.key), attr: { "data-block": String(i) } });
        box = more;
        return;
      }
      if (block.kind === "figure") {
        box.appendChild(helpFigure(block.figure));
        return;
      }
      if (block.kind === "go") {
        this.row(box, t(HELP_PAGES.find(item => item.id === block.page)!.title), () => this.go(block.page));
        return;
      }
      if (block.kind === "say") {
        const words = helpText(block.key, block.names);
        const say = box.createEl("button", {
          cls: "vam-maphelp-say",
          text: words,
          attr: { type: "button", "data-block": String(i) }
        });
        setIcon(say.createSpan("vam-maphelp-say-go"), "message-square");
        say.addEventListener("click", event => {
          event.stopPropagation();
          this.host.say(words, block.slot ? t(block.slot) : "");
        });
        return;
      }
      const line = box.createDiv({ cls: `vam-maphelp-${block.kind}`, attr: { "data-block": String(i) } });
      if (block.kind === "term") line.createEl("strong", { text: t(block.term) });
      line.createSpan({ text: helpText(block.key, block.names) });
    });
  }
}
