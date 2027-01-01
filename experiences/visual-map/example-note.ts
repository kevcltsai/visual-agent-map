import { type App, Component, MarkdownRenderer, setIcon } from "obsidian";
import { t } from "../../i18n";
import { codeRanges, splitFrontmatter } from "../../core/link-rewrite";
import type { ExampleCard } from "./onboarding-example";

/** `![[embed]]`, `[[link|words]]`, `![alt](picture)` or `![alt][reference]`. */
const LOCAL =
  /(?<!\[\[)!\[\[[^\]\n]+\]\]|(?<![![])\[\[([^\]\n]+)\]\]|(?<!!\[)!\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)|(?<!!\[)!\[[^\]\n]*\]\[[^\]\n]*\]/g;

/**
 * The note as it can be shown with no vault behind it. An example has no files, and a name in it could match one of the user's own
 * notes, so links to notes become their words, and pictures and embedded notes go, before Obsidian's renderer sees them.
 */
export function exampleNoteText(markdown: string, title: string): string {
  const body = splitFrontmatter(markdown).body.trimStart();
  const first = /^# +((?! )(?:.*[^ \t\n\r\u2028\u2029]|.)| (?! ))[ \t]*(?:\n|$)/.exec(body);
  const text = (first?.[1] === title ? body.slice(first[0].length) : body).trim();
  const code = codeRanges(text);
  return text.replace(LOCAL, (all: string, link: string | undefined, at: number) => {
    if (code.some(([from, to]) => at >= from && at < to)) return all;
    if (link === undefined) return "";
    const [target, words] = link.split(/\\?\|/);
    return (
      words ??
      target
        .replace(/(?<!#)#.*$/, "")
        .split("/")
        .pop() ??
      target
    );
  });
}

/** One card's finished note in the place of the map: Obsidian's own note look, read only. `dispose` ends what the renderer started. */
export class ExampleNote {
  private readonly owner = new Component();
  private readonly el: HTMLElement;
  private readonly body: HTMLElement;
  private closed = false;

  constructor(app: App, root: HTMLElement, before: HTMLElement, card: ExampleCard, back: () => void) {
    this.el = root.createDiv({ cls: "vam-example-full" });
    root.insertBefore(this.el, before);
    const head = this.el.createDiv({ cls: "vam-example-full-head" });
    const leave = head.createEl("button", { cls: "vam-example-back", attr: { type: "button" } });
    setIcon(leave.createSpan({ attr: { "aria-hidden": "true" } }), "arrow-left");
    leave.createSpan({ text: t("ui.guide_example_back") });
    leave.addEventListener("click", back);
    head.createDiv({ cls: "vam-example-full-title", text: card.title });
    // Holds the keyboard as it opens, so the arrow keys scroll the note.
    this.body = this.el.createDiv({
      cls: "vam-example-full-body",
      attr: { role: "region", tabindex: "0", "aria-label": card.title }
    });
    this.body.addEventListener("click", event => this.follow(event));
    this.body.focus();
    this.owner.load();
    void this.draw(app, card);
  }
  dispose(): void {
    this.closed = true;
    this.owner.unload();
    this.el.remove();
  }
  private async draw(app: App, card: ExampleCard): Promise<void> {
    const page = createDiv({ cls: "vam-example-page markdown-rendered" });
    try {
      await MarkdownRenderer.render(app, exampleNoteText(card.fullNote ?? "", card.title), page, "", this.owner);
      this.keepWebLinks(page);
    } catch {
      page.empty();
      page.createEl("p", { text: card.summary });
    }
    if (!this.closed) this.body.appendChild(page);
  }
  /** Whatever the text still held (HTML, tags): no picture, and only web links and footnotes stay links. */
  private keepWebLinks(page: HTMLElement): void {
    for (const el of Array.from(page.querySelectorAll("video, audio, [src]"))) el.remove();
    for (const link of Array.from(page.querySelectorAll("a"))) {
      const footnote = link.classList.contains("footnote-link") || link.classList.contains("footnote-backref");
      if (footnote || /^(?:https?:\/\/|mailto:)/i.test(link.getAttribute("href") ?? "")) continue;
      const words = createSpan();
      words.replaceChildren(...Array.from(link.childNodes));
      link.replaceWith(words);
    }
  }
  /** A footnote jumps inside this note; left to the app it would open a page that does not exist. Web links are the app's. */
  private follow(event: MouseEvent): void {
    const href = (event.target as HTMLElement).closest("a")?.getAttribute("href");
    if (!href?.startsWith("#")) return;
    event.preventDefault();
    event.stopPropagation();
    Array.from(this.body.querySelectorAll("[id]"))
      .find(el => el.id === href.slice(1))
      ?.scrollIntoView({ block: "center" });
  }
}
