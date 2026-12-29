// What each card says in 逐層看: its words from its note, the marks of the map's own card behind it, and the names of what is in it.
import type { MapDocument, MapNode } from "../../../map-model";
import { cardSummary, unsaidSummary } from "../../../core/deep-summary";
import { cardDepth } from "../../../core/card-depth";
import { trustLevel } from "../../../core/card-trust";
import { pointsFromText } from "../../../core/points-from";
import { hasUncheckedPoints } from "../../../core/unchecked-points";
import { t } from "../../../i18n";
import type { TextItem } from "../canvas-items";
import type { CardRunShown } from "../card-run-chip";
import { pressTag } from "../card-marks";
import { marksOf, UNMARKED, UNRATED, type LevelCard } from "./level-face";
import type { LevelTree } from "./level-tree";
import type { LevelViewHost } from "./level-host";
import { isPointList, notIn, pointsOf } from "./card-points";
import { drawnWhole, withoutPlace } from "./point-list";
import { MapWords, readWords, type CardPart, type NoteWords } from "./card-words";
import type { LevelPicture } from "./level-picture";
import { PlannedCards } from "./planned-cards";
import { setLevelWords } from "./level-words";
import { endPart, headingKey, opensWithConclusion, partsOf, saysMore, withoutRepeat } from "./text-outline";

setLevelWords({ t, endPart, headingKey });

export class LevelCards {
  private words = new Map<string, { text: string; words: NoteWords }>();
  private template = new MapWords();
  /** What was worked out from the words of a card, with those words. */
  private own = new Map<string, { of: readonly unknown[]; is: unknown }>();
  /** While `still` runs nothing on the map changes: each card is read once. */
  private seen: {
    cards: Map<string, LevelCard>;
    nodes: Map<string, MapNode>;
    runs: Map<string, CardRunShown | null>;
  } | null = null;
  /** `treeOf`: the tree a card stands in. `flows`: the look read from top to bottom. */
  constructor(
    private readonly host: Pick<
      LevelViewHost,
      "session" | "plain" | "mapCanvas" | "suggested" | "refs" | "pictureOf" | "runOf"
    >,
    private readonly treeOf: (id: string) => LevelTree,
    private readonly flows: () => boolean,
    private readonly planned = new PlannedCards(),
    private readonly whole = drawnWhole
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
    this.seen = { cards: new Map(), nodes: new Map(this.map?.nodes.map(node => [node.id, node])), runs: new Map() };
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
      const base = {
        why: "",
        kind: "",
        ...UNMARKED,
        below,
        bullets: [],
        parts: [],
        ...UNRATED,
        color: undefined,
        text: true
      };
      return { id, title: this.titleOf(id), line: "", points: "", ...ownOf("", rest.join("\n").trim()), ...base };
    }
    const note = notes.get(id);
    const plain = this.host.plain();
    const shown = note && plain.previewNote(id, note);
    const drawn = this.host.mapCanvas().cardEls.get(id);
    const said = shown?.preview.trim() === shown?.summary.trim();
    const preview = shown ? this.ownText(id, "preview", shown.preview, shown.summary) : "";
    const summary = shown && !plain.lacksSummary(id, note.summary) ? shown.summary : "";
    // Points read from the text itself stand beside the card, not on it as its preview.
    const again = !!note && !!pointsFromText(note);
    const points =
      shown && !said ? [again ? "" : unsaidSummary(summary, shown.preview), preview].filter(Boolean).join("\n\n") : "";
    const body =
      note && this.once(`${id}|more`, [note.detail, summary], () => saysMore(note.detail, summary))
        ? [
            note.detailLead,
            note.detail && this.host.suggested().cards.textWithout(id, this.ownText(id, "detail", note.detail, summary))
          ]
            .filter(Boolean)
            .join("\n\n")
        : "";
    // The points stand on the right of the card; a page that has the text does not say them again over it (the owner, 2026-12-29:
    // 「點入內文，那一些大綱就會重複在 內文最上層。應該要隱藏」).
    const before = body ? (said || isPointList(preview) ? "" : preview) : points;
    const own = this.once(`${id}|own`, [before, body], () => ownOf(before, body));
    const picture = this.pictureOf(id, own.own);
    const texts = [summary, said ? "" : (shown?.preview ?? ""), body ? note!.detail : ""] as const;
    const top = !tree.parent(id);
    const { bullets, over } = this.once(`${id}|bullets`, [...texts, own.own, top, this.flows()], () => {
      const given = pointsOf(texts[0], texts[1], "");
      const bullets = given.length ? given : pointsOf(...texts);
      return { bullets, over: body ? this.withoutPlaceOf(given, preview, { points, before, body, top }) : [] };
    });
    return {
      id,
      title: this.titleOf(id),
      line: summary ? this.lines(cardSummary(summary)) : "",
      points,
      before,
      ...own,
      ...(picture ? { picture } : {}),
      why: drawn?.dataset.changeWhy ?? "",
      ...marksOf(drawn, note?.status ?? "", this.runOf(id)?.failed ?? "", pressTag),
      // One quiet mark says it, not the whole card in its colour.
      ...(this.flows() ? { change: "" } : {}),
      kind: drawn?.querySelector(".vam-hypothesis-tag")?.textContent ?? "",
      below,
      bullets,
      ...(over.length ? { over } : {}),
      parts: this.template.beside(this.wordsOf(id, note?.detail ?? ""), this.titleOf(id)),
      trust: trustLevel(note),
      depth: cardDepth(note),
      markers: note?.markers ?? [],
      color: note?.color,
      text: false
    };
  }
  /** What a page has to say over its text because no card has the room for it, without what the page says anyway. */
  private withoutPlaceOf(
    given: readonly string[],
    preview: string,
    { points, before, body, top }: { points: string; before: string; body: string; top: boolean }
  ): string[] {
    const flows = this.flows();
    const whole = !flows && this.whole(points);
    const left = !top && whole ? notIn(points, given) : withoutPlace(given, top);
    // A preview that is a list beside another list under the sentence: the card shows only the latter.
    const shown = flows ? ownOf(preview, body).own !== body : top || !whole;
    const listed = shown && isPointList(preview) ? notIn(given.join("\n"), pointsOf("", preview, "")) : [];
    return notIn(flows ? ownOf(before, body).own : `${before}\n\n${body}`, [...left, ...listed]);
  }
  /** The look before this one never had pictures; its cards have fixed heights. */
  private pictureOf(id: string, text: string): LevelPicture | undefined {
    if (!this.flows()) return undefined;
    const node = this.seen ? this.seen.nodes.get(id) : this.map?.nodes.find(item => item.id === id);
    const picture = node && this.host.pictureOf?.(node);
    return picture ? { ...picture, inText: embeds(text, picture.key) } : undefined;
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
  /** The line over the text of a card: all its parts, since it leads to them. */
  partsOf({ body }: LevelCard): readonly CardPart[] {
    return partsOf(body).map(name => this.template.part(name));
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
  unchecked(id: string): boolean {
    return hasUncheckedPoints(this.host.session().notes.get(id));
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
    const urgent = ids.map(id => this.runOf(id)?.urgent);
    const failed = urgent.filter(is => is === "failed").length;
    if (failed) return { look: "is-failed", said: t("ui.level_hidden_failed_0", failed) };
    const running = urgent.filter(is => is === "running").length;
    if (running) return { look: "is-running", said: t("ui.level_hidden_running_0", running) };
    const affected = ids.filter(id => cardEls.get(id)?.querySelector(":scope > .vam-change-tag")).length;
    return affected ? { look: "is-affected", said: t("ui.level_hidden_affected_0", affected) } : null;
  }
  /** The words of its mark on the map. */
  tagOf(id: string): string | undefined {
    return marksOf(this.host.mapCanvas().cardEls.get(id), "", "", pressTag).tag?.text;
  }
  /** What runs on it, or how its last run ended. */
  runOf(id: string): CardRunShown | null {
    const known = this.seen?.runs.get(id);
    if (known !== undefined) return known;
    const run = this.host.runOf(id);
    this.seen?.runs.set(id, run);
    return run;
  }
}

/**
 * The text of a card's own page. The preview stands for a text that is not there, or for one shorter than itself; a researched text says
 * all of it again.
 */
export function ownOf(points: string, body: string): Pick<LevelCard, "body" | "own" | "opens"> {
  const first = !!points && (!body || (!opensWithConclusion(body) && body.length < points.length));
  const own = [first ? points : "", body].filter(Boolean).join("\n\n");
  return { body, own, opens: opensWithConclusion(own) };
}

/** The text shows this picture: by its name, which is all an embed has to say. */
export function embeds(text: string, path: string): boolean {
  const name = path.split("/").pop()!;
  return [...text.matchAll(/!\[\[([^\]|#]+)|!\[[^\]]*\]\(<?([^)>]+)/g)].some(([, wiki, link]) => {
    const said = wiki ?? decoded(link);
    return said.trim().split("/").pop() === name;
  });
}
function decoded(link: string): string {
  try {
    return decodeURIComponent(link);
  } catch {
    return link;
  }
}
