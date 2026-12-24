// What each card says in 逐層看: its words from its note, the marks of the map's own card behind it, and the names of what is in it.
import type { MapDocument } from "../../../map-model";
import { cardSummary, unsaidSummary } from "../../../core/deep-summary";
import type { TextItem } from "../canvas-items";
import { pressTag } from "../card-marks";
import type { LevelCard } from "./level-face";
import type { LevelTree } from "./level-tree";
import type { LevelViewHost } from "./level-view";
import { MapWords, readWords, type CardPart, type NoteWords } from "./card-words";
import { partsOf, saysMore, withoutRepeat } from "./text-outline";

export class LevelCards {
  private words = new Map<string, { text: string; words: NoteWords }>();
  private template = new MapWords();
  /** `treeOf`: the tree a card stands in. `flows`: the look read from top to bottom. */
  constructor(
    private readonly host: Pick<LevelViewHost, "session" | "plain" | "mapCanvas" | "suggested">,
    private readonly treeOf: (id: string) => LevelTree,
    private readonly flows: () => boolean
  ) {}
  private get map(): MapDocument | null | undefined {
    return this.host.session().map;
  }
  /** Another map: nothing kept is true of it. */
  forget(): void {
    this.words.clear();
  }

  of(id: string): LevelCard {
    const { notes } = this.host.session();
    const tree = this.treeOf(id);
    const below = tree.kids(id).map(kid => ({ id: kid, title: this.titleOf(kid) }));
    const text = this.textOf(id);
    if (text !== undefined) {
      const [, ...rest] = text.split("\n");
      const base = { why: "", kind: "", ...UNMARKED, below, parts: [], note: undefined, color: undefined, text: true };
      return { id, title: this.titleOf(id), line: "", points: "", body: rest.join("\n").trim(), ...base };
    }
    const note = notes.get(id);
    const plain = this.host.plain();
    const shown = note && plain.previewNote(id, note);
    const drawn = this.host.mapCanvas().cardEls.get(id);
    const said = shown?.preview.trim() === shown?.summary.trim();
    const preview = shown ? this.ownText(shown.preview, shown.summary) : "";
    const summary = shown && !plain.lacksSummary(id, note.summary) ? shown.summary : "";
    return {
      id,
      title: this.titleOf(id),
      line: summary ? this.lines(cardSummary(summary)) : "",
      points: shown && !said ? [unsaidSummary(summary, shown.preview), preview].filter(Boolean).join("\n\n") : "",
      body:
        note && saysMore(note.detail, summary)
          ? [
              note.detailLead,
              note.detail && this.host.suggested().cards.textWithout(id, this.ownText(note.detail, summary))
            ]
              .filter(Boolean)
              .join("\n\n")
          : "",
      why: drawn?.dataset.changeWhy ?? "",
      ...marksOf(drawn, note?.status),
      // One quiet mark says it, not the whole card in its colour.
      ...(this.flows() ? { change: "" } : {}),
      kind: drawn?.querySelector(".vam-hypothesis-tag")?.textContent ?? "",
      below,
      parts: below.length ? [] : this.template.beside(this.wordsOf(id, note?.detail ?? ""), this.titleOf(id)),
      note,
      color: note?.color,
      text: false
    };
  }
  /** A blank line of a conclusion is no line of its own on a card. */
  private lines(summary: string): string {
    return this.flows() ? summary.replace(/\n\s*\n/g, "\n") : summary;
  }
  private ownText(detail: string, summary: string): string {
    return this.flows() ? withoutRepeat(detail, summary) : detail;
  }
  private wordsOf(id: string, text: string): NoteWords {
    const known = this.words.get(id);
    if (known?.text === text) return known.words;
    const words = readWords(text);
    this.words.set(id, { text, words });
    return words;
  }
  /** Reads what all cards of the map have inside: a name on several of them says nothing about one. */
  countNames(ids: Iterable<string>): void {
    const { notes } = this.host.session();
    this.template = new MapWords([...ids].map(id => this.wordsOf(id, notes.get(id)?.detail ?? "")));
  }
  /** The line over the text of a card: all its parts, since it leads to them; with cards below, those that say something. */
  partsOf({ body, below }: LevelCard): readonly CardPart[] {
    return partsOf(body)
      .filter(name => !below.length || !this.template.isTemplate(name))
      .map(name => this.template.part(name));
  }
  titleOf(id: string): string {
    const node = this.map?.nodes.find(item => item.id === id);
    if (node) return this.host.session().notes.get(id)?.title ?? node.path.split("/").pop()!.replace(/\.md$/, "");
    return this.textOf(id)?.split("\n")[0].trim() ?? "";
  }
  private textOf(id: string): string | undefined {
    const item = this.map?.canvasItems?.find(each => each.id === id);
    return item?.kind === "text" ? (item as TextItem).text : undefined;
  }
  chipOf(id: string): HTMLElement | null | undefined {
    return this.host.mapCanvas().cardEls.get(id)?.querySelector<HTMLElement>(".vam-node-header > .vam-status");
  }
}

const UNMARKED = { tag: null, change: "", status: "", failed: "", look: {} };
/** What the map's own card says about itself besides its words. */
export function marksOf(
  card?: HTMLElement,
  status = ""
): Pick<LevelCard, "tag" | "change" | "status" | "failed" | "look"> {
  const tag = card?.querySelector<HTMLElement>(":scope > :is(.vam-change-tag, .vam-proof-tag)");
  return {
    tag: tag ? { text: tag.textContent ?? "", look: tag.className, press: pressTag(tag) } : null,
    change: card?.dataset.treeChange ?? "",
    status,
    look: {
      bold: card?.dataset.topicStyleBold,
      border: card?.dataset.topicStyleBorder,
      size: card?.dataset.topicStyleSize
    },
    failed: card?.querySelector(":scope > .vam-card-error")?.getAttribute("title") ?? ""
  };
}
/** What runs on a card, said as the map's own card says it. */
export function statusOf(from: HTMLElement, chip: HTMLElement): HTMLElement {
  chip.className = `${from.className} vam-level-status`;
  if (chip.textContent !== from.textContent) chip.textContent = from.textContent;
  chip.title = from.textContent ?? "";
  return chip;
}
