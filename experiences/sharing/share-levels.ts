// 「閱讀」 (experiences/visual-map/levels/), for the exported page. The page runs the same view; what the view reads from the notes' Markdown is worked
// out here, by the map's own LevelCards, because the file carries no Markdown.
import type { MapDocument } from "../../map-model";
import type { Note } from "../../repository";
import { LevelCards } from "../visual-map/levels/level-cards";
import type { LevelViewHost } from "../visual-map/levels/level-host";
import type { LevelTree } from "../visual-map/levels/level-tree";
import type { CardPart } from "../visual-map/levels/card-words";
import { endPart, withoutRepeat } from "../visual-map/levels/text-outline";
import { treeTextNodes } from "../visual-map/canvas-items";
import { zoneTrees } from "../visual-map/tree-zones";
import { tonedNote, toneText, type ToneText } from "../visual-map/picture-tone-places";
import { picturesInTones, readPictures, type MapTones } from "../visual-map/plain-texts";
import { t } from "../../i18n";
import { plainWikilinks } from "./share-build";
import type { ShareLevels, SharePart, SharePayload, SharePictureTone, ShareReading } from "./share-format";

/** How the map was being read when the file was made. The card that was open is left out: a file always opens at the whole map. */
export interface LevelsShown {
  /** 「閱讀」 was on the screen, not 「編輯」. */
  shown: boolean;
  /** The look before 2026-12-24, which the settings can go back to. */
  tabs: boolean;
  /** The third level was folded. */
  two: boolean;
}

const partOf = ({ text, at }: CardPart): SharePart =>
  text === at ? plainWikilinks(text) : [plainWikilinks(text), plainWikilinks(at)];

/** A link says its words, as in the note of the file: never the folder of the note it leads to. A picture stays, it is not read as words. */
const linksByName = (text: string): string =>
  text.replace(/!?\[\[[^\]\n]+\]\]/g, link => (link.startsWith("!") ? link : plainWikilinks(link)));

/** topic id -> what its page and the place beside it say that only the Markdown of its note tells. */
export function shareReadings(
  map: MapDocument,
  notes: ReadonlyMap<string, Note>,
  { withNotes, tabs = false, only }: { withNotes: boolean; tabs?: boolean; only?: readonly string[] }
): Map<string, ShareReading> {
  // Without the notes in the file its cards have nothing more to say.
  const read = (text: string): string => (withNotes ? linksByName(text) : "");
  const given = new Map(
    [...notes].map(([id, note]) => [
      id,
      { ...note, detail: read(note.detail), detailLead: read(note.detailLead ?? ""), preview: read(note.preview) }
    ])
  );
  const below = new Map<string, string[]>();
  const above = new Map<string, string>();
  for (const { id, parentId } of [
    ...map.nodes,
    ...treeTextNodes(
      map.canvasItems ?? [],
      map.nodes.map(({ id }) => id)
    ).attached
  ])
    if (parentId) {
      below.set(parentId, [...(below.get(parentId) ?? []), id]);
      above.set(id, parentId);
    }
  const pictures = readPictures(map);
  // A card around a picture without a topic hangs on the picture there, though the map gives it no card above.
  for (const { tree } of pictures)
    for (const { id } of map.nodes) {
      const over = above.has(id) || !tree.has(id) ? null : tree.parent(id);
      if (over) above.set(id, over);
    }
  const host = {
    session: () => ({ map, notes: given, path: "" }),
    plain: () => ({ previewNote: (_id: string, note: Note) => note, lacksSummary: () => false }),
    mapCanvas: () => ({ cardEls: new Map<string, HTMLElement>() }),
    suggested: () => ({ cards: { of: () => [], textWithout: (_id: string, text: string) => text } }),
    refs: () => ({ linked: { titleOf: () => undefined, cardOf: () => undefined } }),
    // The file says nothing of the AI work on a card.
    runOf: () => null
  } as unknown as LevelViewHost;
  const cards = new LevelCards(
    host,
    () =>
      ({
        kids: (id: string) => below.get(id) ?? [],
        parent: (id: string) => above.get(id) ?? null
      }) as unknown as LevelTree,
    () => !tabs,
    undefined,
    // The page draws at most six of them beside a card, also in the older look.
    () => false
  );
  // The trees of a picture book are not shown there, nor are one or two topics that stand alone: their names do not count.
  const trees = zoneTrees(map.nodes).filter(({ kind }) => kind !== "book");
  const known = new Set(zoneTrees(map.nodes).flatMap(({ ids }) => ids));
  const alone = map.nodes.filter(({ id }) => !known.has(id)).map(({ id }) => id);
  const onMap = [...trees.flatMap(({ ids }) => ids), ...(alone.length > 2 ? alone : [])];
  // The cards around a picture are read there, also where they stand in no tree of the map.
  const around = map.nodes.map(({ id }) => id).filter(id => pictures.some(({ tree }) => tree.has(id)));
  const shown = only ?? [...new Set([...onMap, ...around])];
  const out = new Map<string, ShareReading>();
  cards.still(() => {
    cards.countNames(shown);
    for (const id of shown) {
      const note = given.get(id);
      if (!note) continue;
      const card = cards.of(id);
      const parts = cards.partsOf(card).map(partOf);
      const beside = card.parts.map(partOf);
      const repeats = (text: string): boolean => !tabs && withoutRepeat(text, note.summary) !== text;
      const reading: ShareReading = {
        ...(card.body ? { text: true as const } : {}),
        ...(card.points ? { preview: true as const } : {}),
        ...(card.points && card.own !== card.body ? { points: true as const } : {}),
        ...(card.body && card.before ? { before: true as const } : {}),
        ...(card.opens ? { opens: true as const } : {}),
        ...(card.body && repeats(note.detail) ? { repeats: true as const } : {}),
        ...(card.points && repeats(note.preview) ? { previewRepeats: true as const } : {}),
        ...(card.bullets.length ? { bullets: [...card.bullets] } : {}),
        ...(card.over ? { over: [...card.over] } : {}),
        ...(parts.length ? { parts } : {}),
        ...(beside.length ? { beside } : {})
      };
      if (Object.keys(reading).length) out.set(id, reading);
    }
  });
  return out;
}

/** The tones of every picture explained by cards, and what its cards say in each. */
function pictureTones(
  map: MapDocument,
  notes: ReadonlyMap<string, Note>,
  tones: MapTones | undefined,
  readings: ReadonlyMap<string, ShareReading>,
  withNotes: boolean
): SharePictureTone[] {
  return picturesInTones(map, id => notes.get(id)?.title ?? "", t("ui.list_separator")).map(({ at, tone }) => {
    const cards = map.nodes.map(({ id }) => id).filter(id => at.tree.has(id));
    const told = new Map<string, Note>();
    for (const id of cards) {
      const note = notes.get(id);
      const said = toneText<keyof ToneText>(at, tone, id, tab => tones?.texts.get(id)?.[tab]);
      if (note) told.set(id, tonedNote(note, said));
    }
    const differs = [...shareReadings(map, told, { withNotes, only: cards })].filter(
      ([id, reading]) => JSON.stringify(reading) !== JSON.stringify(readings.get(id))
    );
    return {
      image: at.image.id,
      name: plainWikilinks(tone.label),
      places: tone.places.map(({ owner, tabId }): [string, string] => [owner, tabId]),
      ...(differs.length ? { reading: Object.fromEntries(differs) } : {})
    };
  });
}

const HEADING = /<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/g;
/** The headings of these notes that open their sources or their log: the page folds those parts, and has no dictionary to know them by. */
function endNames(notes: readonly string[]): Pick<ShareLevels, "sources" | "log"> {
  const found = { sources: new Set<string>(), log: new Set<string>() };
  for (const html of notes)
    for (const [, inside] of html.matchAll(HEADING)) {
      const name = inside
        .replace(/<[^>]*>/g, "")
        .replace(/&amp;/g, "&")
        .trim();
      const part = endPart(name);
      if (part) found[part].add(name);
    }
  return {
    ...(found.sources.size ? { sources: [...found.sources] } : {}),
    ...(found.log.size ? { log: [...found.log] } : {})
  };
}

/** The file with what 「閱讀」 needs. Without `source.levels` (a file made elsewhere than on an open map) nothing is added. */
export function withLevels(
  payload: SharePayload,
  {
    map,
    notes,
    levels,
    tones
  }: { map: MapDocument; notes: ReadonlyMap<string, Note>; levels?: LevelsShown; tones?: MapTones },
  withNotes: boolean
): SharePayload {
  if (!levels) return payload;
  const readings = shareReadings(map, notes, { withNotes, tabs: levels.tabs });
  const nodes = payload.nodes.map(node => {
    const reading = readings.get(node.id);
    return reading ? { ...node, reading } : node;
  });
  const ofPictures = pictureTones(map, notes, tones, readings, withNotes);
  return {
    ...payload,
    nodes,
    levels: {
      ...(levels.shown ? { shown: true as const } : {}),
      ...(levels.tabs ? { tabs: true as const } : {}),
      ...(levels.two ? { two: true as const } : {}),
      ...endNames(nodes.flatMap(({ detailHtml }) => detailHtml ?? [])),
      ...(ofPictures.length ? { pictureTones: ofPictures } : {})
    }
  };
}
