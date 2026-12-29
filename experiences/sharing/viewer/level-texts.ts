// What each card says in 「閱讀」 on the exported page. The map reads it from the Markdown of the notes (levels/level-cards.ts); the page has the
// texts as the notes looked, and beside them what only the Markdown could tell (share-levels.ts).
import { cardSummary, nameOfPoint, sentenceWithList } from "../../../core/deep-summary";
import type { CardDepth } from "../../../core/card-depth";
import type { CardPart } from "../../visual-map/levels/card-words";
import { marksOf, UNMARKED, UNRATED, type LevelCard } from "../../visual-map/levels/level-face";
import type { CardSource } from "../../visual-map/levels/level-host";
import type { LevelPicture } from "../../visual-map/levels/level-picture";
import type { LevelTree } from "../../visual-map/levels/level-tree";
import { setLevelWords } from "../../visual-map/levels/level-words";
import { readCover } from "./image-data";
import { viewerLinkHref } from "./detail";
import type { ShareNodePayload, SharePart, SharePayload, ShareReading } from "../share-format";
import type { ShareViewerUi } from "../share-viewer-ui";
import type { ViewerRef, ViewerText } from "./text-data";
import type { Make } from "./legend";
import { drawPoints, withoutPlace } from "../../visual-map/levels/point-list";
import { AFTER_NAME } from "../../visual-map/levels/point-name";

export interface LevelTextsHost {
  make: Make;
  ui(): ShareViewerUi;
  /** The language on screen; `translated` when it is not the one the notes are written in. */
  language(): string;
  translated(): boolean;
  info: ReadonlyMap<string, ShareNodePayload>;
  texts: ReadonlyMap<string, ViewerText>;
  refs: readonly ViewerRef[];
  cards: ReadonlyMap<string, HTMLElement>;
  /** The pictures of the file by name. */
  assets: Readonly<Record<string, string>>;
  /** A card's texts as they are shown now. */
  textOf(item: ShareNodePayload): Pick<ShareNodePayload, "title" | "summary" | "previewHtml">;
  /** The card shows the texts of a tone tab. */
  toned(id: string): boolean;
  markersOf(item: ShareNodePayload): LevelCard["markers"];
  /** The note of a card in the language on screen. */
  fillNote(into: HTMLElement, id: string): void;
  fillHtml(into: HTMLElement, html: string): void;
  /** What its note says beside its texts, where that is another one than in the file. */
  readingOf?(item: ShareNodePayload): ShareReading | undefined;
}

/** What a name leads to: the parts of a text, in the order they have in every language. */
const NAMED = "h1, h2, h3, h4, h5, h6, strong, mark, td, li";
const keyOf = (text: string): string =>
  text
    .replace(/[*_=`#]/g, "")
    .trim()
    .toLowerCase();
const letters = (text: string): string => text.replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();

export interface LevelTexts extends CardSource {
  /** Draws a text this view asked for. */
  draw(text: string, into: HTMLElement, id: string): void;
}

/** `treeOf`: the tree a card stands in. `own`: what else than the page's own the cards say. */
export type LevelTextsOf = (treeOf: (id: string) => LevelTree, own?: Partial<LevelTextsHost>) => LevelTexts;

export function createLevelTexts(page: LevelTextsHost, told: NonNullable<SharePayload["levels"]>): LevelTextsOf {
  const ends = { sources: new Set((told.sources ?? []).map(keyOf)), log: new Set((told.log ?? []).map(keyOf)) };
  setLevelWords({
    t: (key, ...values) =>
      values.reduce<string>(
        (text, value, i) => text.replace(`{${i}}`, () => String(value)),
        (page.ui().levels as Record<string, string | undefined>)[key.replace(/^ui\./, "")] ?? ""
      ),
    headingKey: keyOf,
    endPart: heading => (ends.sources.has(keyOf(heading)) ? "sources" : ends.log.has(keyOf(heading)) ? "log" : null)
  });
  return (treeOf, own) =>
    textsWith(own ? Object.assign(Object.create(page) as LevelTextsHost, own) : page, told, ends, treeOf);
}

function textsWith(
  host: LevelTextsHost,
  told: NonNullable<SharePayload["levels"]>,
  ends: Record<"sources" | "log", Set<string>>,
  treeOf: (id: string) => LevelTree
): LevelTexts {
  /** What stands for a text until it is drawn: the texts of a card are HTML, which this view only passes on. */
  const PREVIEW = "\u0001preview",
    NOTE = "\u0001note",
    POINTS = "\u0001points";
  const readingOf = (item: ShareNodePayload): ShareReading => {
    const reading = host.readingOf?.(item) ?? item.reading;
    return reading && typeof reading === "object" ? reading : {};
  };

  /** Language and card -> words of the note as written -> the same words in that language. */
  const names = new Map<string, ReadonlyMap<string, string>>();
  function namesOf(id: string): ReadonlyMap<string, string> {
    const key = `${host.language()}\n${id}`;
    const known = names.get(key);
    if (known) return known;
    const found = new Map<string, string>();
    const html = host.info.get(id)?.detailHtml;
    if (typeof html === "string") {
      const [before, after] = [host.make("div"), host.make("div")];
      host.fillHtml(before, html);
      host.fillNote(after, id);
      const now = after.querySelectorAll(NAMED);
      before.querySelectorAll(NAMED).forEach((el, i) => {
        const word = keyOf(el.textContent ?? ""),
          said = (now[i]?.textContent ?? "").trim();
        if (!word || !said) return;
        if (!found.has(word)) found.set(word, said);
        for (const part of [ends.sources, ends.log]) if (part.has(word)) part.add(keyOf(said));
      });
    }
    names.set(key, found);
    return found;
  }
  const partsIn = (id: string, parts: readonly SharePart[] | undefined): CardPart[] => {
    if (!Array.isArray(parts)) return [];
    const given = (parts as readonly SharePart[]).map(part =>
      typeof part === "string" ? { text: part, at: part } : { text: part[0], at: part[1] }
    );
    if (!host.translated()) return given;
    const now = namesOf(id);
    return given.flatMap(({ at }) => {
      const key = keyOf(at);
      const text = now.get(key) ?? [...now].find(([word]) => word.startsWith(key))?.[1];
      return text ? [{ text, at: text }] : [];
    });
  };

  const list = (points: unknown): readonly string[] =>
    Array.isArray(points) ? (points as unknown[]).filter(each => typeof each === "string") : [];

  /** In another language only the summary is translated, with its own points: the names of the sections stand there for the others. */
  const bulletsIn = ({ bullets }: ShareReading, summary: string): readonly string[] =>
    host.translated()
      ? (sentenceWithList(summary)?.points ?? []).map(point => {
          const named = nameOfPoint(point);
          return (named ? named.name + AFTER_NAME + named.says : point)
            .replace(/\*\*|==|`/g, "")
            .replace(/[^\S\n]*\[([^\]]*)\]\([^)]*\)/g, " $1");
        })
      : list(bullets);

  function overIn(id: string, says: ShareReading, bullets: readonly string[], top: boolean): readonly string[] {
    if (!says.text) return [];
    const left = withoutPlace(bullets, top);
    if (!left.length) return left;
    const text = host.make("div");
    host.fillNote(text, id);
    const said = letters(text.textContent ?? "");
    return left.filter(point => !said.includes(letters(point)));
  }

  const flat = (summary: string): string =>
    told.tabs ? cardSummary(summary) : cardSummary(summary).replace(/\n\s*\n/g, "\n");
  /** 查不到來源 on the map opens a menu; here a press says how many claims, as on the page's own card. */
  const pressOf = (tag: HTMLElement) => {
    const why = tag.getAttribute("aria-label");
    if (!why) return undefined;
    return (at: HTMLElement): void => {
      const open = at.getAttribute("aria-expanded") !== "true";
      at.setAttribute("aria-expanded", String(open));
      at.textContent = open ? why : host.ui().unsourced;
    };
  };

  function pictureOf(item: ShareNodePayload): LevelPicture | undefined {
    const cover = told.tabs ? undefined : readCover(item.cover, host.assets);
    if (!cover) return undefined;
    const { asset, src, frame } = cover;
    const found = item.previewCover?.asset === asset ? item.previewCover : undefined;
    const source = found && viewerLinkHref(found.source);
    const credit = source && typeof found.credit === "string" ? found.credit : "";
    const inText = typeof item.detailHtml === "string" && item.detailHtml.includes(`"vam-asset:${asset}"`);
    return { src, key: asset, frame, inText, ...(source ? { source, credit } : {}) };
  }
  function read(id: string, tree: LevelTree): LevelCard {
    const below = tree.kids(id).map(kid => ({ id: kid, title: titleOf(kid) }));
    const text = host.texts.get(id)?.text;
    const item = host.info.get(id);
    if (!item) {
      const body = (text ?? "").split("\n").slice(1).join("\n").trim();
      const none = {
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
      return { id, title: titleOf(id), line: "", points: "", body, own: body, opens: false, ...none };
    }
    const says = readingOf(item);
    const shown = host.textOf(item);
    const summary = typeof shown.summary === "string" ? shown.summary : "";
    const drawn = host.cards.get(id);
    // The preview is not translated: in another language the conclusion stands for it, as beside a card.
    const points = says.preview && !host.translated() && shown.previewHtml ? PREVIEW : "";
    const body = says.text ? NOTE : "";
    const bullets = bulletsIn(says, summary);
    // A card without a text has its points to read, in every language.
    const alone = body ? "" : points || (says.preview && bullets.length ? POINTS : "");
    // In another language they are told by the translated summary, as beside the card.
    const over = host.translated() ? overIn(id, says, bullets, !tree.parent(id)) : list(says.over);
    // Every card of the map has a status, and the small cards keep room for its mark.
    const mark = marksOf(drawn, "complete", "", pressOf);
    const picture = pictureOf(item);
    return {
      id,
      title: titleOf(id),
      line: summary.trim() ? flat(summary) : "",
      points,
      body,
      own: body ? (says.points ? points : "") + body : alone,
      before: says.before ? points : alone,
      opens: says.opens === true,
      why: "",
      ...mark,
      tag: mark.tag && { ...mark.tag, text: host.ui().unsourced },
      kind: drawn?.querySelector(".vam-node-header > .vam-hypothesis-tag:not(.vam-card-markers)")?.textContent ?? "",
      below,
      bullets,
      ...(over.length ? { over } : {}),
      parts: below.length ? [] : partsIn(id, says.beside),
      trust: ([1, 2, 3] as unknown[]).includes(item.trust) ? item.trust : undefined,
      depth: ([1, 2] as unknown[]).includes(item.depth) ? (item.depth as CardDepth) : 0,
      markers: host.markersOf(item),
      color: drawn?.dataset.topicColor,
      ...(picture ? { picture } : {}),
      text: false
    };
  }
  function titleOf(id: string): string {
    const item = host.info.get(id);
    if (item) return String(host.textOf(item).title ?? "");
    const ref = host.refs.find(each => each.id === id);
    if (ref) return ref.title ?? host.ui().refUnavailable;
    return host.texts.get(id)?.text.split("\n")[0].trim() ?? "";
  }

  /** The first paragraph only says the conclusion again: it goes, and a picture in it stays (levels/text-outline.ts withoutRepeat). */
  function dropRepeat(into: HTMLElement, id: string): void {
    const first = Array.from(into.children).find(el => el.tagName === "P" && el.textContent?.trim());
    if (!first) return;
    const item = host.info.get(id);
    const summary = letters(String((item && host.textOf(item).summary) ?? ""));
    const picture = first.querySelector("img, .vam-image-omitted");
    if (!picture) {
      if (host.translated() ? first === into.firstElementChild : summary.includes(letters(first.textContent ?? "")))
        first.remove();
      return;
    }
    let keep: Element = picture;
    while (keep.parentElement && keep.parentElement !== first) keep = keep.parentElement;
    while (first.firstChild && first.firstChild !== keep) first.firstChild.remove();
  }
  function draw(text: string, into: HTMLElement, id: string): void {
    const item = host.info.get(id);
    if (item && text === POINTS) {
      drawPoints(into, bulletsIn(readingOf(item), String(host.textOf(item).summary ?? "")));
      return;
    }
    if (!item || !(text.startsWith(PREVIEW) || text.startsWith(NOTE))) {
      for (const block of text.split(/\n\s*\n/)) into.append(host.make("p", undefined, block));
      return;
    }
    const says = readingOf(item);
    const part = (repeats: boolean, fillIn: (box: HTMLElement) => void): void => {
      const box = host.make("div");
      fillIn(box);
      if (repeats) dropRepeat(box, id);
      into.append(...Array.from(box.childNodes));
    };
    if (text.startsWith(PREVIEW))
      part(!!says.previewRepeats, box => {
        host.fillHtml(box, String(host.textOf(item).previewHtml ?? ""));
        // The points stand on the right of the card: a page with the text does not say them again over it.
        if (says.text) box.querySelector(":scope > .vam-hover-summary")?.remove();
      });
    if (text.endsWith(NOTE)) {
      // A heading of the sources is known by the name it has in this language.
      if (host.translated()) namesOf(id);
      part(!!says.repeats && !host.toned(id), box => host.fillNote(box, id));
    }
    // A link to another card of this map: this view follows it as a link between two notes.
    for (const link of Array.from(into.querySelectorAll<HTMLElement>("a.vam-node-link"))) {
      link.classList.add("internal-link");
      link.dataset.href = link.getAttribute("href") ?? "";
    }
  }

  let seen: Map<string, LevelCard> | null = null;
  const of = (id: string): LevelCard => {
    const card = seen?.get(id) ?? read(id, treeOf(id));
    seen?.set(id, card);
    return card;
  };
  return {
    of,
    titleOf,
    draw,
    forget: () => names.clear(),
    still: run => {
      if (seen) return run();
      seen = new Map();
      try {
        return run();
      } finally {
        seen = null;
      }
    },
    // Which names say something was worked out when the file was made.
    countNames: () => {},
    partsOf: ({ id }) => partsIn(id, host.info.has(id) ? readingOf(host.info.get(id)!).parts : undefined),
    tagOf: id => of(id).tag?.text,
    runOf: () => null,
    markFolded: () => {},
    unchecked: id => host.info.get(id)?.uncheckedPoints === true
  };
}
