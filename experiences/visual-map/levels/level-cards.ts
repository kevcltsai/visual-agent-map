// What each card says in 逐層看: its words from its note, the marks of the map's own card behind it, and the names of what is in it.
import type { MapDocument } from "../../../map-model";
import { cardSummary, unsaidSummary } from "../../../core/deep-summary";
import type { TextItem } from "../canvas-items";
import { pressTag } from "../card-marks";
import type { LevelCard } from "./level-face";
import type { LevelTree } from "./level-tree";
import type { LevelViewHost } from "./level-view";
import { headingKey, isDull, partsOf, saysMore } from "./text-outline";

/** A part name on this many cards of a map comes from a template: it does not say what one of them is about. */
const SHARED_NAME = 3;

export class LevelCards {
  private parts = new Map<string, { text: string; parts: readonly string[] }>();
  private shared = new Set<string>();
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
    this.parts.clear();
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
    const summary = shown && !plain.lacksSummary(id, note.summary) ? shown.summary : "";
    return {
      id,
      title: this.titleOf(id),
      line: summary ? cardSummary(summary) : "",
      points: shown && !said ? [unsaidSummary(summary, shown.preview), shown.preview].filter(Boolean).join("\n\n") : "",
      body:
        note && saysMore(note.detail, summary)
          ? [note.detailLead, note.detail && this.host.suggested().cards.textWithout(id, note.detail)]
              .filter(Boolean)
              .join("\n\n")
          : "",
      why: drawn?.dataset.changeWhy ?? "",
      ...marksOf(drawn, note?.status),
      // One quiet mark says it, not the whole card in its colour.
      ...(this.flows() ? { change: "" } : {}),
      kind: drawn?.querySelector(".vam-hypothesis-tag")?.textContent ?? "",
      below,
      parts: below.length
        ? []
        : this.partsIn(id, note?.detail ?? "").filter(part => !this.shared.has(headingKey(part))),
      note,
      color: note?.color,
      text: false
    };
  }
  /** What a card without cards below has inside, by the names of its parts; those that say nothing about it are left out. */
  private partsIn(id: string, text: string): readonly string[] {
    const known = this.parts.get(id);
    if (known?.text === text) return known.parts;
    const parts = partsOf(text).filter(part => !isDull(part));
    this.parts.set(id, { text, parts });
    return parts;
  }
  /** How many cards of the map have a part of this name. */
  countNames(ids: Iterable<string>): void {
    const { notes } = this.host.session();
    const count = new Map<string, number>();
    for (const id of ids)
      for (const key of new Set(this.partsIn(id, notes.get(id)?.detail ?? "").map(headingKey)))
        count.set(key, (count.get(key) ?? 0) + 1);
    this.shared = new Set([...count].filter(([, cards]) => cards >= SHARED_NAME).map(([key]) => key));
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
