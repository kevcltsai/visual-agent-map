import { setIcon } from "obsidian";
import { t } from "../i18n";
import {
  matchingSources,
  type CitedCard,
  type CitedSource,
  type SourceKind,
  type SourceMark
} from "../core/cited-sources";

/**
 * 「卡片引用過的來源」 in the data sources panel: one row per source, with the cards that cite it. The panel is drawn anew whenever the
 * user's own sources change, so this part is made once per opening and moves into each new panel, with its search words, its unfolded
 * rows, its place and the keyboard as they were.
 */

export interface CitedSourcesHost {
  openWeb(url: string): void;
  /** The address as it is opened; null for one VAM does not open (a password in it, far too long). */
  webAddress(url: string): string | null;
  openNote(path: string): void;
  noteExists(path: string): boolean;
  /** Closes the panel and shows the card, at the sentence that cites the source where the screen can mark one. */
  toCard(card: CitedCard): void;
}
export interface CitedSourcesShown {
  rows: readonly CitedSource[];
  /** Cards whose text could not be read. */
  unread: number;
  /** False while cards of other maps are still being read: the total is not known yet. */
  whole: boolean;
}

/** A longer list gets a search field. */
const SEARCH_FROM = 10;
/** Cards a row names before 「還有 N 張」. */
const NAMED = 2;
/** Rows drawn at once; the rest follow in the next moments, so a very long list never holds the panel up. */
const AT_ONCE = 60;
/** How often a new panel is asked, 16 ms apart, whether it can be scrolled back to where the last one was. */
const SETTLES = 12;
const ICONS: Record<SourceKind, string> = {
  web: "globe",
  note: "file-text",
  outside: "folder-open",
  unknown: "circle-help"
};

/** The note's own words, where it has some. */
const MARKS = {
  unverified: "note.source_unverified",
  unread: "note.sentence_source_unread",
  long: "note.sentence_source_too_long",
  compare: "note.sentence_compare",
  unsourced: "note.sentence_unsourced",
  searched: "ui.cited_sources_searched"
} as const satisfies Record<SourceMark, string>;

export class CitedSourcesList {
  private readonly head: HTMLElement;
  private readonly headButton: HTMLButtonElement;
  private readonly headText: HTMLElement;
  private readonly body: HTMLElement;
  private readonly search: HTMLInputElement;
  private readonly unread: HTMLElement;
  private readonly list: HTMLElement;
  private panel: HTMLElement | null = null;
  private shown: CitedSourcesShown | null = null;
  private drawn = "";
  private readonly unfolded = new Set<string>();
  private readonly rowEls = new Map<string, HTMLElement>();
  /** What the keyboard was on, by its `data-cited` name. */
  private kept: { top: number; focus: string | null } | null = null;
  /** The place to go back to, until a panel stands that is long enough: a new one gets its height a moment later. */
  private wanted: number | null = null;
  private settling: number | null = null;
  private more: number | null = null;
  /** The input method has a window open over the search field: moving the field now would lose what is being typed. */
  composing = false;

  constructor(
    parent: HTMLElement,
    private readonly host: CitedSourcesHost
  ) {
    this.head = parent.createEl("h4", { cls: "vam-map-sources-part vam-cited-head" });
    this.headButton = this.head.createEl("button", { cls: "vam-cited-head-button", attr: { "data-cited": "head" } });
    this.headText = this.headButton.createSpan();
    setIcon(this.headButton.createSpan({ cls: "vam-map-sources-icon", attr: { "aria-hidden": "true" } }), "arrow-down");
    this.headButton.addEventListener("click", event => {
      event.stopPropagation();
      this.toList();
    });
    this.body = parent.createDiv({ cls: "vam-cited" });
    this.search = this.body.createEl("input", {
      cls: "vam-cited-search",
      attr: {
        type: "search",
        spellcheck: "false",
        autocomplete: "off",
        placeholder: t("ui.cited_sources_search"),
        "aria-label": t("ui.cited_sources_search"),
        "data-cited": "search"
      }
    });
    this.search.addEventListener("compositionstart", () => (this.composing = true));
    this.search.addEventListener("compositionend", () => {
      this.composing = false;
      this.draw();
    });
    this.search.addEventListener("input", () => {
      if (!this.composing) this.draw();
    });
    // Esc and Enter of the input method choose or drop a word; they are not for the panel.
    this.search.addEventListener("keydown", (event: KeyboardEvent) => {
      if (event.isComposing) event.stopPropagation();
    });
    this.unread = this.body.createEl("p", { cls: "vam-hint vam-cited-unread", attr: { role: "status" } });
    this.list = this.body.createDiv({ cls: "vam-cited-list", attr: { role: "list" } });
    this.paintHead();
  }

  /** The panel is about to go: where it was scrolled to and what the keyboard was on. */
  remember(): void {
    if (!this.panel) return;
    this.kept = { top: this.wanted ?? this.panel.scrollTop, focus: this.focused() };
    this.panel = null;
  }
  /** Into the panel drawn in its place. */
  attach(panel: HTMLElement): void {
    this.panel = panel;
    panel.append(this.head, this.body);
    panel.addEventListener("scroll", () => this.paintArrow());
    this.paintArrow();
    const kept = this.kept;
    this.kept = null;
    if (!kept) return;
    this.wanted = kept.top;
    this.settle(SETTLES);
    this.focus(kept.focus);
  }
  private settle(tries: number): void {
    if (this.settling !== null) window.clearTimeout(this.settling);
    this.settling = null;
    const { panel, wanted } = this;
    if (!panel || wanted === null) return;
    panel.scrollTop = wanted;
    if (tries && Math.abs(panel.scrollTop - wanted) > 1)
      this.settling = window.setTimeout(() => this.settle(tries - 1), 16);
    else this.wanted = null;
  }
  dispose(): void {
    if (this.more !== null) window.clearTimeout(this.more);
    if (this.settling !== null) window.clearTimeout(this.settling);
    this.more = this.settling = null;
    this.panel = null;
    this.head.remove();
    this.body.remove();
  }

  show(shown: CitedSourcesShown): void {
    this.shown = shown;
    this.paintHead();
    if (!this.composing) this.draw();
    this.paintArrow();
  }
  private paintHead(): void {
    const shown = this.shown;
    this.headText.setText(
      shown?.whole && shown.rows.length ? t("ui.cited_sources_title_0", shown.rows.length) : t("ui.cited_sources_title")
    );
  }
  /** The heading stays in sight; pressing it brings its list up under it. */
  private toList(): void {
    if (this.panel) this.panel.scrollTop = this.listTop();
  }
  private listTop(): number {
    return this.body.offsetTop - this.head.offsetHeight - 8;
  }
  /** The arrow of the heading shows only while the list is still further down. */
  private paintArrow(): void {
    const { panel } = this;
    if (!panel) return;
    const end = Math.min(this.listTop(), panel.scrollHeight - panel.clientHeight);
    const there = panel.scrollTop >= end - 1;
    this.head.toggleClass("is-there", there);
    // Its list is in sight already: a heading, nothing to press.
    this.headButton.setAttr("aria-disabled", String(there));
  }

  private draw(): void {
    const shown = this.shown;
    if (!shown) return;
    const searches = shown.rows.length > SEARCH_FROM || !!this.search.value;
    const rows = searches ? matchingSources(shown.rows, this.search.value) : [...shown.rows];
    const missing = rows.filter(row => row.kind === "note" && !this.host.noteExists(row.path!)).map(row => row.key);
    const now = JSON.stringify([rows, missing, shown.unread, shown.whole, shown.rows.length]);
    if (now === this.drawn) return;
    this.drawn = now;
    const focus = this.focused();
    const held = this.firstInSight();
    this.search.toggleClass("is-off", !searches);
    this.unread.setText(shown.whole && shown.unread ? t("ui.cited_sources_unread_0", shown.unread) : "");
    this.unread.toggleClass("is-off", !shown.whole || !shown.unread);

    if (this.more !== null) window.clearTimeout(this.more);
    this.more = null;
    this.list.empty();
    this.rowEls.clear();
    if (!rows.length) {
      if (shown.rows.length) this.list.createEl("p", { cls: "vam-hint", text: t("ui.map_search_none") });
      else if (shown.whole) this.list.createEl("p", { cls: "vam-hint", text: t("ui.cited_sources_none") });
      return;
    }
    const gone = new Set(missing);
    let at = 0;
    const some = (until: number): void => {
      for (; at < Math.min(until, rows.length); at++) this.row(rows[at], gone.has(rows[at].key));
    };
    const needed = [held?.key, focus?.split("\n")[1]].map(key => rows.findIndex(row => row.key === key));
    some(Math.max(...needed) + AT_ONCE + 1);
    const next = (): void => {
      this.more = null;
      some(at + AT_ONCE);
      if (at < rows.length) this.more = window.setTimeout(next, 0);
    };
    if (at < rows.length) this.more = window.setTimeout(next, 0);
    // What was being read stays where it stood, whatever came or went above it.
    const same = held && this.rowEls.get(held.key);
    if (same && this.panel) this.panel.scrollTop += same.getBoundingClientRect().top - held.top;
    this.focus(focus);
  }
  private firstInSight(): { key: string; top: number } | null {
    if (!this.panel?.getBoundingClientRect || !this.panel.scrollTop) return null;
    const from = this.panel.getBoundingClientRect().top + this.head.offsetHeight;
    for (const [key, el] of this.rowEls) {
      const box = el.getBoundingClientRect();
      if (box.bottom > from) return { key, top: box.top };
    }
    return null;
  }

  private row(source: CitedSource, gone: boolean): void {
    const { host } = this;
    const row = this.list.createDiv({ cls: "vam-cited-row", attr: { role: "listitem" } });
    this.rowEls.set(source.key, row);
    setIcon(row.createSpan({ cls: "vam-map-sources-icon", attr: { "aria-hidden": "true" } }), ICONS[source.kind]);
    const text = row.createDiv({ cls: "vam-cited-text" });
    const line = text.createDiv({ cls: "vam-cited-line" });
    const web = source.url ? host.webAddress(source.url) : null;
    const opens = !!web || (source.kind === "note" && !gone);
    if (opens) {
      const link = line.createEl("a", {
        cls: "vam-cited-open",
        text: source.title,
        attr: {
          href: web ?? "#",
          title: source.url ?? source.path!,
          dir: "auto",
          "data-cited": `open\n${source.key}`
        }
      });
      link.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        if (source.url) host.openWeb(source.url);
        else host.openNote(source.path!);
      });
    } else line.createSpan({ cls: "vam-cited-name", text: source.title, attr: { dir: "auto" } });
    const meta =
      source.kind === "web"
        ? // A page nobody named is called by its address already.
          source.title.startsWith(source.site)
          ? ""
          : source.site
        : source.kind === "outside"
          ? t("ui.cited_sources_outside")
          : gone
            ? t("ui.cited_sources_unreadable")
            : "";
    if (meta) line.createSpan({ cls: "vam-map-sources-meta", text: meta });

    const cards = text.createDiv({
      cls: "vam-cited-cards",
      attr: { role: "group", "aria-label": t("ui.cited_sources_cards_0", source.cards.length) }
    });
    const name = (card: CitedCard): void => {
      const item = cards.createSpan({ cls: "vam-cited-card" });
      const button = item.createEl("button", {
        cls: "vam-cited-card-open",
        text: card.title,
        attr: { dir: "auto", "data-cited": `card\n${source.key}\n${card.id}` }
      });
      button.addEventListener("click", event => {
        event.stopPropagation();
        host.toCard(card);
      });
      if (card.mark)
        item.createSpan({
          cls: "vam-cited-mark",
          text: t(MARKS[card.mark])
        });
    };
    // A card the note doubts is not left for 「還有 N 張」 to hide.
    const cited = [...source.cards].sort((a, b) => (a.mark ? 0 : 1) - (b.mark ? 0 : 1));
    const all = this.unfolded.has(source.key) || source.cards.length <= NAMED;
    cited.slice(0, all ? undefined : NAMED).forEach(name);
    if (all) return;
    const rest = cards.createEl("button", {
      cls: "vam-cited-more",
      text: t("ui.cited_sources_more_0", source.cards.length - NAMED),
      attr: { "data-cited": `more\n${source.key}` }
    });
    rest.addEventListener("click", event => {
      event.stopPropagation();
      this.unfolded.add(source.key);
      const next = cited[NAMED];
      cited.slice(NAMED).forEach(name);
      // The keyboard goes on at the first card that came; removing the pressed button would send it out of the panel.
      this.focus(`card\n${source.key}\n${next.id}`);
      rest.remove();
    });
  }

  private focused(): string | null {
    const active = this.head.ownerDocument?.activeElement as HTMLElement | null | undefined;
    if (!active || !(this.head.contains(active) || this.body.contains(active))) return null;
    return active.dataset?.cited ?? null;
  }
  private focus(name: string | null): void {
    if (!name) return;
    const all = [this.headButton, this.search, ...Array.from(this.list.querySelectorAll<HTMLElement>("[data-cited]"))];
    const same = all.find(el => el.dataset?.cited === name);
    // Its source is gone: the keyboard stays in the panel.
    (same ?? this.headButton).focus({ preventScroll: true });
  }
}
