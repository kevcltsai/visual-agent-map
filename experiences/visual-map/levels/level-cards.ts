// What each card says in 逐層看: its words from its note, the marks of the map's own card behind it, and the names of what is in it.
import type { MapDocument, MapNode } from "../../../map-model";
import { cardSummary, unsaidSummary } from "../../../core/deep-summary";
import { t } from "../../../i18n";
import type { TextItem } from "../canvas-items";
import { pressTag } from "../card-marks";
import type { LevelCard } from "./level-face";
import type { LevelTree } from "./level-tree";
import type { LevelViewHost } from "./level-view";
import { MapWords, readWords, type CardPart, type NoteWords } from "./card-words";
import { isPlanned, PlannedCards } from "./planned-cards";
import { partsOf, saysMore, withoutRepeat } from "./text-outline";

export class LevelCards {
  private words = new Map<string, { text: string; words: NoteWords }>();
  private template = new MapWords();
  /** What was worked out from the words of a card, with those words. */
  private own = new Map<string, { of: readonly unknown[]; is: unknown }>();
  /** While `still` runs nothing on the map changes: each card is read once. */
  private seen: { cards: Map<string, LevelCard>; nodes: Map<string, MapNode> } | null = null;
  /** `treeOf`: the tree a card stands in. `flows`: the look read from top to bottom. */
  constructor(
    private readonly host: Pick<LevelViewHost, "session" | "plain" | "mapCanvas" | "suggested" | "refs">,
    private readonly treeOf: (id: string) => LevelTree,
    private readonly flows: () => boolean,
    private readonly planned = new PlannedCards()
  ) {}
  private get map(): MapDocument | null | undefined {
    return this.host.session().map;
  }
  /** Another map: nothing kept is true of it. */
  forget(): void {
    this.words.clear();
    this.own.clear();
  }
  /** Laying a map out and drawing it asks for the same cards many times; on a map of hundreds that is what takes long. */
  still<T>(run: () => T): T {
    if (this.seen) return run();
    this.seen = { cards: new Map(), nodes: new Map(this.map?.nodes.map(node => [node.id, node])) };
    try {
      return run();
    } finally {
      this.seen = null;
    }
  }

  of(id: string): LevelCard {
    const card = this.seen?.cards.get(id) ?? this.read(id);
    this.seen?.cards.set(id, card);
    return card;
  }
  /** Worked out again only when one of `from` is another. */
  private once<T>(key: string, from: readonly unknown[], work: () => T): T {
    const known = this.own.get(key);
    if (known && known.of.every((part, i) => part === from[i])) return known.is as T;
    const is = work();
    this.own.set(key, { of: from, is });
    return is;
  }
  private read(id: string): LevelCard {
    const { notes } = this.host.session();
    const tree = this.treeOf(id);
    const below = tree.kids(id).map(kid => ({ id: kid, title: this.titleOf(kid) }));
    const planned = this.planned.cardOf(id, below);
    if (planned) return planned;
    const linked = this.host.refs().linked.cardOf(id);
    if (linked) return linked;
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
    const preview = shown ? this.ownText(id, "preview", shown.preview, shown.summary) : "";
    const summary = shown && !plain.lacksSummary(id, note.summary) ? shown.summary : "";
    return {
      id,
      title: this.titleOf(id),
      line: summary ? this.lines(cardSummary(summary)) : "",
      points: shown && !said ? [unsaidSummary(summary, shown.preview), preview].filter(Boolean).join("\n\n") : "",
      body:
        note && this.once(`${id}|more`, [note.detail, summary], () => saysMore(note.detail, summary))
          ? [
              note.detailLead,
              note.detail &&
                this.host.suggested().cards.textWithout(id, this.ownText(id, "detail", note.detail, summary))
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
  private ownText(id: string, part: string, detail: string, summary: string): string {
    if (!this.flows()) return detail;
    return this.once(`${id}|${part}`, [detail, summary], () => withoutRepeat(detail, summary));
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
      .filter(name => below.every(({ id }) => isPlanned(id)) || !this.template.isTemplate(name))
      .map(name => this.template.part(name));
  }
  titleOf(id: string): string {
    const node = this.seen ? this.seen.nodes.get(id) : this.map?.nodes.find(item => item.id === id);
    if (node) return this.host.session().notes.get(id)?.title ?? node.path.split("/").pop()!.replace(/\.md$/, "");
    return (
      this.planned.titleOf(id) ?? this.host.refs().linked.titleOf(id) ?? this.textOf(id)?.split("\n")[0].trim() ?? ""
    );
  }
  private textOf(id: string): string | undefined {
    const item = this.map?.canvasItems?.find(each => each.id === id);
    return item?.kind === "text" ? (item as TextItem).text : undefined;
  }
  /** On a card whose cards are folded: the most urgent of what they would show, so that folding hides no failure. */
  markFolded(face: HTMLElement, id: string): void {
    const more = face.querySelector<HTMLElement>(":scope > .vam-level-more");
    if (!more) return;
    const worst = this.worstOf(this.treeOf(id).under(id));
    let mark = more.querySelector<HTMLElement>(".vam-level-folded");
    if (!worst) return void mark?.remove();
    if (mark?.firstElementChild?.className !== worst.look) {
      mark?.remove();
      mark = more.createSpan({ cls: "vam-level-folded", prepend: true });
      mark.createSpan(worst.look);
    }
    mark.title = worst.said;
  }
  /** The most urgent mark on any of these cards, as a class, and how many have it. */
  private worstOf(ids: readonly string[]): { look: string; said: string } | null {
    const { cardEls } = this.host.mapCanvas();
    const count = (selector: string): number => ids.filter(id => cardEls.get(id)?.querySelector(selector)).length;
    const failed = count(":scope > .vam-card-error, .vam-node-header > :is(.vam-status-error, .vam-status-failed)");
    if (failed) return { look: "is-failed", said: t("ui.level_hidden_failed_0", failed) };
    const running = count(".vam-node-header > :is(.vam-status-running, .vam-status-queued, .vam-status-waiting)");
    if (running) return { look: "is-running", said: t("ui.level_hidden_running_0", running) };
    const affected = count(":scope > .vam-change-tag");
    return affected ? { look: "is-affected", said: t("ui.level_hidden_affected_0", affected) } : null;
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
  // The step, the stage and the time stand apart on the map's card by room alone, which their words don't carry.
  // The time brings its own separator along.
  const parts = Array.from(from.children, part => part.textContent?.replace(/^[\s·・]+|\s+$/g, "")).filter(Boolean);
  const said = parts.length > 1 ? parts.join(" · ") : (from.textContent ?? "");
  if (chip.textContent !== said) chip.textContent = said;
  chip.title = said;
  return chip;
}
