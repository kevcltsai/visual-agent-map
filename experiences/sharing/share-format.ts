import { bracketSideFree } from "../visual-map/summary-bracket-geometry";
import type { MapDocument } from "../../map-model";
import type { ContentLanguage } from "../../i18n";
import { readTopicColor, readTopicStyle, type TopicColor, type TopicStyle } from "../../topic-colors";
import { CARD_WIDTH, clampCardHeight, clampCardWidth } from "../../map-graph";
import { branchDirectionOf, layoutDirectionFor, type BranchDirection } from "../../layouts/compose";
import { layoutOf, type MapLayout } from "../../map-layout";
import { shownEnds } from "../../core/relation-direction";
import { readTopicMarkers, type TopicMarker } from "../../topic-markers";
import { readTopicLinks } from "../../topic-links";
import {
  HYPOTHESIS_LEANINGS,
  HYPOTHESIS_STRENGTHS,
  type HypothesisLeaning,
  type HypothesisStrength
} from "../../note-values";
import { visibleKnowledgeRefs } from "../visual-map/knowledge-refs";

/** The `vam-share` v1 file format: one self-contained HTML file carrying this payload in `<script id="vam-map">`. */
export const SHARE_FORMAT = "vam-share";
export const SHARE_VERSION = 1;
export type ShareLanguage = "en" | "zh-TW" | "zh-CN";

/**
 * The languages a share can be translated into (D-2026-10-114): the three interface languages plus Japanese, Korean
 * and Spanish from the output-only table. A literal list, not a runtime import of `i18n/languages.ts`, so the viewer
 * bundle never pulls the dictionaries in; the type check and a unit test keep it equal to the registry ids.
 */
export const SHARE_TRANSLATION_LANGUAGES = [
  "zh-TW",
  "zh-CN",
  "en",
  "ja",
  "ko",
  "es"
] as const satisfies readonly ContentLanguage[];
/**
 * `contentLanguage` of a file whose original language could not be told (a map with Latin or other text nothing
 * recognises). BCP 47 "undetermined": it takes none of the six translation languages' places, and the viewer names no
 * source language for it.
 */
export const SHARE_UNKNOWN_LANGUAGE = "und";
/** The language of a file's original text: a registry language, or {@link SHARE_UNKNOWN_LANGUAGE}. */
export type ShareOriginalLanguage = ContentLanguage | typeof SHARE_UNKNOWN_LANGUAGE;
export type ShareTranslationLanguage = (typeof SHARE_TRANSLATION_LANGUAGES)[number];
export const isShareTranslationLanguage = (value: unknown): value is ShareTranslationLanguage =>
  typeof value === "string" && (SHARE_TRANSLATION_LANGUAGES as readonly string[]).includes(value);

/** Topic types the file can name (the map's own list without the ordinary "topic"), and the shapes they take. Literal lists: the viewer bundle imports no plugin module. */
export const SHARE_NODE_KINDS = ["action", "atomic", "hypothesis", "evidence", "conclusion"] as const;
export type ShareNodeKind = (typeof SHARE_NODE_KINDS)[number];
export const SHARE_NODE_SHAPES = ["rect", "ellipse", "diamond", "folded", "hexagon"] as const;
export type ShareNodeShape = (typeof SHARE_NODE_SHAPES)[number];
/** The relation kinds of the map (topic relations and anchor relations share them). */
export const SHARE_RELATION_KINDS = [
  "supports",
  "contradicts",
  "verifies",
  "derives_from",
  "related",
  "prerequisite"
] as const;
export type ShareRelationKind = (typeof SHARE_RELATION_KINDS)[number];
/** Longest relation description or frame name that travels (the map's own limit is 200). */
export const SHARE_LABEL_LIMIT = 200;
const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === "string" && (list as readonly string[]).includes(value);

/** One edit to a diagram's flat node list (elements and text nodes in document order, the `<svg>` itself first): a text node's new text, or an element's attributes (a value of null removes the attribute). */
export type ShareDiagramPatchOp = [number, string] | [number, Record<string, string | null>];
/**
 * A translated diagram (D-2026-10-122): null keeps the original drawing; `{check, patch}` edits the original drawing
 * (`check` ties the patch to it); `{svg}` carries the whole translated drawing when a patch cannot describe it.
 */
export type ShareDiagramTranslation = { check: string; patch: ShareDiagramPatchOp[] } | { svg: string } | null;

/**
 * One note's text in a translated language. New files carry the compact form (D-2026-10-122): `detailSegments` holds
 * the translated text units of the original `detailHtml` (null keeps the original unit), `detailCheck` ties them to
 * that original, and `detailDiagrams` the diagrams; the viewer rebuilds the note from the original. `detailHtml` is
 * the legacy whole-note form: read-only, never written any more.
 */
export interface ShareNodeTranslation {
  title: string;
  summary: string;
  reason?: string;
  detailHtml?: string;
  detailSegments?: Array<string | null>;
  detailCheck?: string;
  detailDiagrams?: ShareDiagramTranslation[];
  /** Optional: the words VAM itself wrote into the note, original to translated (share-program-words.ts). */
  detailMarks?: Record<string, string>;
  /** Optional: `outOfBook` in this language. */
  outOfBook?: string;
}
/** The map-level text in a translated language. */
export interface ShareMapTranslation {
  title: string;
  /** Optional: the words that stand on the map outside the cards (text blocks, brackets, frames, relations, pictures, references), original to translated. A book has none. */
  texts?: Record<string, string>;
}

/** Size thresholds (bytes) for the preview warning and the "leave the images out" suggestion. */
export const SHARE_SIZE_WARN_BYTES = 10 * 1024 * 1024;
export const SHARE_SIZE_SUGGEST_NO_IMAGES_BYTES = 20 * 1024 * 1024;
/** A file attachment (pdf, office file…) larger than this is listed in the file but its bytes are not embedded. */
export const SHARE_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
/** The only data-URI prefix an attachment's bytes may carry: the viewer offers it as an opaque download, never opens it. */
export const SHARE_ATTACHMENT_DATA_PREFIX = "data:application/octet-stream;base64,";
/** Longest edge (px) of an embedded image. */
export const SHARE_IMAGE_MAX_EDGE = 1600;
/** OQ-1 (owner decision): shares include the full note content unless the exporter turns it off. */
export const SHARE_DEFAULT_INCLUDE_DETAIL = true;

/**
 * P1 carries no Markdown `detail` (D-2026-10-110): the viewer reads `detailHtml` only, and whatever is not rendered
 * (comments, reference definitions) can then never travel. The field was removed from the types rather than left
 * optional-but-unused; P2 can add an optional `detail?: string` back without changing `version`.
 */
export interface ShareNodePayload {
  id: string;
  parentId: string | null;
  x: number;
  y: number;
  collapsed: boolean;
  /** Optional (card-resize): a custom card width, 200-560 and not 280. Absent means the standard width; `version` stays 1. */
  width?: number;
  /** Optional (card-height): a custom card height, 80-720. Absent means as tall as the content; `version` stays 1. */
  height?: number;
  /** Optional (share-match-map): the height the map measured for this ring member (a card around an annotated image), so the viewer solves the ring with the map's sizes. Written only for ring members; `version` stays 1. */
  ringHeight?: number;
  /** Optional (text-then-topic): the text block (in `textNodes`, on the same `parentId`) this topic follows. Absent means a direct child; `version` stays 1. */
  afterTextId?: string;
  status: "idea" | "completed";
  title: string;
  summary: string;
  /** Optional (ticket 33): whitelisted topic marker ids in fixed order. Absent means none; `version` stays 1. */
  markers?: TopicMarker[];
  /** Optional (ticket 37): a whitelisted topic colour id. Absent means none; `version` stays 1. */
  color?: TopicColor;
  /** Optional (card-style): whitelisted topic style tokens. Absent means none; `version` stays 1. The viewer checks them again. */
  style?: TopicStyle[];
  /** Optional (topic-links): normalized http(s) hrefs of the topic. Absent means none; `version` stays 1. The viewer checks each again. */
  links?: string[];
  /** Optional (share-complete): the topic type (not "topic"); only a whitelisted value is written. Absent means an ordinary topic; `version` stays 1. The viewer checks it again. */
  kind?: ShareNodeKind;
  /** Optional (share-complete): the card's shape when it is not the rounded default; only a whitelisted value is written. The viewer checks it again. */
  shape?: ShareNodeShape;
  /** Detail rendered to sanitized HTML at export time; images reference `assets` by name. */
  detailHtml?: string;
  /** Optional: what the map shows beside the card while the pointer rests on it; only with the notes in the file. Cleaned like `detailHtml`. */
  previewHtml?: string;
  /** Optional: the picture in that preview, which the card itself does not show; only with notes and images in the file. */
  previewCover?: SharePreviewCover;
  /** Optional: the card's texts in the tone tabs of its tree, by tab id; a tab with no text for this card is absent. The HTML is cleaned like `detailHtml`. */
  tones?: Record<string, ShareToneText>;
  /** Optional (share-match-map): this branch's own growth direction (already cleaned by the map reader). Absent means the map's. `version` stays 1. */
  layout?: { direction: BranchDirection };
  /** Optional (analysis tree v3): only on a root; "analysis" means its whole tree grows down like the map's Analysis tree, "book" names it a book tree. Absent otherwise. `version` stays 1. */
  treeKind?: "analysis" | "book";
  /** Optional: how far the card's text can be trusted, as the map worked it out (core/card-trust.ts); the viewer draws the same frame. Absent in older files. */
  trust?: 1 | 2 | 3;
  /** Optional: its points were written by the AI without looking anything up (core/unchecked-points.ts). Absent otherwise. */
  uncheckedPoints?: true;
  /** Optional: how many claims of the card have no source (0: no cited source could be opened), while the map shows its 查不到來源 tag. */
  unsourced?: number;
  /** Optional: on the map of a picture book, what the map says on a card the book leaves out. */
  outOfBook?: string;
  /** Optional: how many sheets lie under the card in the map (core/card-depth.ts). Absent means none. Only written with the notes: without them there is nothing more to read. */
  depth?: 1 | 2;
  /** Optional: a hypothesis's leaning and strength, for the tag on its card; only whitelisted words are written. */
  leaning?: HypothesisLeaning;
  strength?: HypothesisStrength;
  /** Optional (share-match-map): the card's cover picture; only with notes and images in the file. Default look values are not written. `version` stays 1. */
  cover?: ShareCoverPayload;
  /** Optional: what 「閱讀」 says of this card that only its Markdown tells (share-levels.ts). Absent when there is nothing to say. */
  reading?: ShareReading;
  /** Optional (D-2026-10-116): this note's text per translated language, keyed by language id. The original stays in the fields above. */
  translations?: Record<string, ShareNodeTranslation>;
}

/**
 * Optional (tree-text-node): a user-written text node. `parentId` is the topic it hangs under, or null for an orphan
 * (no parent topic left); an orphan is shown as free text at its own x/y. `text` is plain text, never HTML.
 */
export interface ShareTextNodePayload {
  id: string;
  parentId: string | null;
  text: string;
  x: number;
  y: number;
  /** Optional: the width the user set (px). Absent means as wide as the text. */
  width?: number;
  /** Optional (canvas-text-node): ids of the topics a free text block is linked to; present only when it has live links. */
  links?: string[];
}

/**
 * Optional (summary-bracket): a curly brace around a run of sibling subtrees, with the user's conclusion text beyond it.
 * `members` is the whole run (first to last sibling, in order); the card heights are only known on the page, so the viewer
 * draws the brace from the cards it lays out. `side` is the side of the run the brace stands on. `text` is plain text, never HTML.
 */
export interface ShareSummaryPayload {
  id: string;
  parentId: string;
  members: string[];
  /** "free": the arrangement has cards on every side, the page finds the side with room. */
  side: "right" | "left" | "down" | "up" | "free";
  text: string;
}

/** One card in one tone tab of its tree; what is missing here is missing in the tab. */
export interface ShareToneText {
  summary?: string;
  previewHtml?: string;
  detailHtml?: string;
}
/** A tone tab beside a tree. `shown`: the tree stood on this tab when the file was made; `folds`: the cards folded or unfolded in that tab only. */
export interface ShareTonePayload {
  root: string;
  id: string;
  name: string;
  shown?: true;
  folds?: Record<string, boolean>;
}

/** The picture in a card's preview, with its author and licence and the page it comes from. */
export interface SharePreviewCover {
  asset: string;
  credit?: string;
  source?: string;
}

/** The card's cover picture: `asset` names an `assets` entry; `frame` is [x, y, w, h] as 0-1 fractions of the picture. */
export interface ShareCoverPayload {
  asset: string;
  frame?: [number, number, number, number];
  size?: number;
  position?: "bottom" | "left" | "right";
}

/** One anchor of an annotated image (only `image-2d` positions): x and y are 0-1 fractions of the picture. */
export interface ShareAnchorPayload {
  id: string;
  x: number;
  y: number;
  note?: string;
}

/**
 * Optional (share-match-map): an annotated image on the canvas. `asset` is absent when the picture is not in the file
 * (no images, or it could not be read): the viewer then draws a placeholder. The vault path never travels.
 */
export interface ShareImagePayload {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  asset?: string;
  note?: string;
  /** Optional (share-complete): `true` for a free picture (a plain image of the map, not an annotated one); the viewer draws it without the annotation bar. */
  free?: true;
  /** Optional: the id of the topic in `nodes` that stands for this picture (the picture's root, a title bar on its top edge). Written only when that topic is in the file; the viewer checks it again. */
  topic?: string;
  anchors: ShareAnchorPayload[];
  /** anchor -> topic relations (either direction in the map; `toAnchor`: the line is read from the topic to the anchor). `kind` and `description` are optional (share-complete), plain text only; the viewer checks `kind` again. */
  links?: Array<{
    anchor: string;
    topic: string;
    ring?: true;
    toAnchor?: true;
    kind?: ShareRelationKind;
    description?: string;
  }>;
}

/** Optional (share-complete): a relation between two topics in the file; both ends are in `nodes`, never the same. `description` is plain text. */
export interface ShareRelationPayload {
  kind: ShareRelationKind;
  from: string;
  to: string;
  description?: string;
}

/** Optional (share-complete): a frame the map draws around cards. `members` are ids present in the file (topics, pictures, text blocks); `label` is plain text. */
export interface ShareBoundaryPayload {
  id: string;
  members: string[];
  label?: string;
}

/** Optional (share-complete): a file a note embeds. `name` is the key of `assets` (when the bytes travel) and of the card; `file` is the file name only, never a path. */
export interface ShareAttachmentPayload {
  name: string;
  file: string;
  size: number;
  asset?: string;
}

/**
 * Optional (knowledge-reference): a reference to a card of another map. `x`/`y` are absolute like a text node's. Only the
 * title the original had at share time travels (never a path, an id of the other map or its text); no `title` means the
 * original could not be used.
 */
export interface ShareRefPayload {
  id: string;
  parentId: string;
  x: number;
  y: number;
  title?: string;
}

/** A name of a part of a text; a pair when the words in the text that a press leads to are others. */
export type SharePart = string | [string, string];
/** How 「閱讀」 shows a card (experiences/visual-map/levels/level-cards.ts), worked out at export: the page has no Markdown to read it from. */
export interface ShareReading {
  /** Its text says more than the card. */
  text?: true;
  /** Its preview says more than the card. */
  preview?: true;
  /** The preview stands before the text on the card's own page. */
  points?: true;
  /** On the older page the preview stands before the text. */
  before?: true;
  /** That page starts with the text's own conclusion. */
  opens?: true;
  /** The first paragraph of the text, or of the preview, only says the conclusion of the card again. */
  repeats?: true;
  previewRepeats?: true;
  /** The points on the right of the card. */
  bullets?: string[];
  /** Those that stand over its text, because no place beside a card has room for them. */
  over?: string[];
  /** The parts of its text. */
  parts?: SharePart[];
  /** The names beside the card on the whole map. */
  beside?: SharePart[];
}
/** A tone of a picture explained by cards: its texts stand with the cards (`ShareNodePayload.tones`), by tab. */
export interface SharePictureTone {
  image: string;
  name: string;
  /** What the tab is kept under (the picture, its topic or a part), and the tab. */
  places: Array<[owner: string, tab: string]>;
  /** What the cards say in this tone, where that is not as in the original. */
  reading?: Record<string, ShareReading>;
}
/** How the map was being read when the file was made (not which card was open: the file opens at the whole map), and the names its notes give their sources and their log. */
export interface ShareLevels {
  /** 「閱讀」 was on the screen, not 「編輯」. */
  shown?: true;
  /** The look before 2026-12-24. */
  tabs?: true;
  /** The third level was folded. */
  two?: true;
  sources?: string[];
  log?: string[];
  pictureTones?: SharePictureTone[];
}

/** What the map's canvas was like on its maker's screen. Everything is optional: older files have none of it. */
export interface ShareCanvas {
  width?: number;
  height?: number;
  /** The fonts the map was drawn in, first choice first, and the language its browser picks glyphs and breaks lines for: another list wraps other lines. */
  font?: string;
  locale?: string;
  /** The map is not tidied at a fold: folding moves no card, unfolding only what the revealed cards cover. Absent in older files: every fold arranges the whole map. */
  foldsInPlace?: true;
}
export interface SharePayload {
  format: typeof SHARE_FORMAT;
  version: typeof SHARE_VERSION;
  title: string;
  language: ShareLanguage;
  exportedAt: string;
  source: { vamVersion: string; mapId: string };
  /** How the map stood when the file was made: the file opens with cards of that size, at the map's topic. `width` and `height` are the size its canvas had; absent in older files, which open zoomed to show everything. */
  viewport: { x: number; y: number; zoom: number } & ShareCanvas;
  /** Optional: the map draws a named area behind each of its trees. */
  treeAreas?: true;
  /** Optional: the map can be read level by level. Absent in older files, which show the map with all its cards. */
  levels?: ShareLevels;
  /** Optional: the size its maker reads previews at, in percent. Absent means 120, the standard. */
  previewScale?: number;
  nodes: ShareNodePayload[];
  /** Optional: the tone tabs beside the trees, in their order. Absent when no tree has one. */
  tones?: ShareTonePayload[];
  /** Optional (tree-text-node): present only when the map has text nodes; absent keeps older files byte-identical. `version` stays 1. */
  textNodes?: ShareTextNodePayload[];
  /** Optional (knowledge-reference): references hung under cards of this map; absent when there are none. `version` stays 1. */
  refs?: ShareRefPayload[];
  /** Optional (summary-bracket): present only when the map has a drawable bracket; absent keeps older files byte-identical. `version` stays 1. */
  summaries?: ShareSummaryPayload[];
  /** Optional (share-match-map): the map's layout when it is not the default (right, standard spacing). `version` stays 1. */
  layout?: MapLayout;
  /** Optional (share-match-map): annotated images; absent when the map has none. `version` stays 1. */
  images?: ShareImagePayload[];
  /** Optional (share-complete): topic relations; absent when the map has none. `version` stays 1. */
  relations?: ShareRelationPayload[];
  /** Optional (share-complete): frames around cards; absent when the map has none. `version` stays 1. */
  boundaries?: ShareBoundaryPayload[];
  /** Optional (share-complete): files the notes embed; absent when there are none. `version` stays 1. */
  attachments?: ShareAttachmentPayload[];
  assets: Record<string, string>;
  /** Optional (D-2026-10-116). Language id of the original text; any registry language, so it may lie outside the six. */
  contentLanguage?: string;
  /** Optional. Every language the file carries, the original first. Absent means the original only. */
  languages?: string[];
  /** Optional. The language to open in; absent means follow the reader's browser, then fall back to the original. */
  defaultLanguage?: string;
  /** Optional. Map-level text per translated language. */
  translations?: Record<string, ShareMapTranslation>;
  /** Optional (book-share-reading-mode): present only for an illustrated book shared with full notes; the page the file opens on. `version` stays 1. */
  book?: { open: "read" | "map" };
}

/** What the exporter hands over per note. Only these fields can reach the file. */
export interface ShareNoteInput {
  title: string;
  summary: string;
  status: string;
  /** Topic type from the note; anything not on the whitelist is dropped when the payload is built. */
  kind?: unknown;
  /** The card's shape (computed by the exporter); anything not on the whitelist is dropped when the payload is built. */
  shape?: unknown;
  /** Worked out by the exporter from the note's records. */
  trust?: 1 | 2 | 3;
  uncheckedPoints?: true;
  unsourced?: number;
  outOfBook?: string;
  depth?: 0 | 1 | 2;
  /** Hypothesis leaning and strength; anything not on the whitelist is dropped when the payload is built. */
  leaning?: unknown;
  strength?: unknown;
  /** Topic marker ids from the note; anything not on the whitelist is dropped when the payload is built. */
  markers?: readonly unknown[];
  /** Topic colour id from the note; anything not on the whitelist is dropped when the payload is built. */
  color?: unknown;
  /** Topic style tokens from the note; anything not on the whitelist is dropped when the payload is built. */
  style?: readonly unknown[];
  /** Topic link list from the note; only valid http(s) addresses survive when the payload is built. */
  links?: readonly unknown[];
  /** Rendered, sanitized HTML (supplied by the Obsidian-side exporter). */
  detailHtml?: string;
  /** The same for the preview beside the card. */
  previewHtml?: string;
  /** The card's texts in the tone tabs of its tree. */
  tones?: Record<string, ShareToneText>;
}

export interface ShareOptions {
  includeDetail: boolean;
  includeImages: boolean;
  language: ShareLanguage;
  vamVersion: string;
  exportedAt: string;
  /** name -> data URL, embedded only when includeImages is true. */
  assets?: Record<string, string>;
  /** Files the notes embed (name, file name, byte size); `assets[name]` holds the bytes when they travel. Kept only with includeDetail. */
  attachments?: readonly { name: string; file: string; size: number }[];
  /** topic id -> cover picture asset name and look. Used only when includeDetail and includeImages; an asset not in `assets` is ignored. */
  covers?: Readonly<
    Record<
      string,
      { asset: string; frame?: { x: number; y: number; w: number; h: number } | null; size?: number; position?: string }
    >
  >;
  /** ring member topic id -> its rendered card height in the map (share-match-map). Absent for maps without rings. */
  ringHeights?: Readonly<Record<string, number>>;
  /** annotated or free image id -> asset name. Same rule as `covers`. */
  imageAssets?: Readonly<Record<string, string>>;
  /** reference id -> the original's title read at share time, or null when it could not be used. A reference not listed counts as unavailable. */
  refTitles?: Readonly<Record<string, string | null>>;
  /** Turns free text into plain text (the exporter passes `plainWikilinks`); identity when absent. */
  plainText?: (text: string) => string;
  /** Illustrated book only (the exporter decides): the page the file opens on. Written only together with includeDetail. */
  bookOpen?: "read" | "map";
  /** The size of the map's canvas when the share dialog opened. */
  canvas?: ShareCanvas;
  /** topic id -> the picture in its preview. */
  previewCovers?: Readonly<Record<string, SharePreviewCover>>;
  /** The tone tabs of the trees in the file (share-tones.ts). */
  tones?: ShareTonePayload[];
  /** The size the maker reads previews at, in percent; 120 is the standard. */
  previewScale?: number;
  /** Whether the map draws a named area behind each tree. */
  treeAreas?: boolean;
  /** An illustrated book's title (the root card's title); the map's name is used when it is empty. */
  bookTitle?: string;
}

const optionalText = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
};

/** A card's tone texts as the file carries them: without the notes only the summaries, which stand on the cards. */
function shareToneTexts(
  tones: Readonly<Record<string, ShareToneText>> | undefined,
  withNotes: boolean
): Record<string, ShareToneText> | undefined {
  const kept = Object.entries(tones ?? {}).flatMap(([id, text]): Array<[string, ShareToneText]> => {
    const out: ShareToneText = {};
    if (text.summary?.trim()) out.summary = text.summary;
    if (withNotes && text.previewHtml?.trim()) out.previewHtml = text.previewHtml;
    if (withNotes && text.detailHtml?.trim()) out.detailHtml = text.detailHtml;
    return Object.keys(out).length ? [[id, out]] : [];
  });
  return kept.length ? Object.fromEntries(kept) : undefined;
}

/** Same limit as `cleanText` in canvas-items.ts, kept literal so the viewer bundle imports nothing new. */
const SHARE_TEXT_LIMIT = 2000;

/** The map's text nodes for the payload: a parent that is missing or the node itself makes it an orphan (parentId null), never dropped. */
function shareRefs(
  map: MapDocument,
  titles: Readonly<Record<string, string | null>>,
  plain: (text: string) => string
): ShareRefPayload[] {
  const parents = new Map(map.nodes.map(node => [node.id, node]));
  const out: ShareRefPayload[] = [];
  for (const ref of visibleKnowledgeRefs(map)) {
    const parent = parents.get(ref.parentId);
    if (!parent) continue;
    const raw = titles[ref.id];
    const title = typeof raw === "string" ? plain(raw).replace(/\s+/g, " ").trim().slice(0, SHARE_TEXT_LIMIT) : "";
    out.push({
      id: ref.id,
      parentId: parent.id,
      x: parent.x + ref.x,
      y: parent.y + ref.y,
      ...(title ? { title } : {})
    });
  }
  return out;
}

function shareTextNodes(map: MapDocument): ShareTextNodePayload[] {
  const ids = new Set(map.nodes.map(node => node.id));
  const seen = new Set<string>();
  const out: ShareTextNodePayload[] = [];
  for (const item of map.canvasItems ?? []) {
    const raw = item as unknown as Record<string, unknown>;
    if (raw.kind !== "text" || typeof raw.id !== "string" || !raw.id || seen.has(raw.id)) continue;
    if (typeof raw.text !== "string") continue;
    const text = raw.text.trim().slice(0, SHARE_TEXT_LIMIT);
    if (!text || typeof raw.x !== "number" || typeof raw.y !== "number") continue;
    if (!Number.isFinite(raw.x) || !Number.isFinite(raw.y)) continue;
    seen.add(raw.id);
    const parentId = typeof raw.parentId === "string" && ids.has(raw.parentId) ? raw.parentId : null;
    const links: string[] = [];
    if (parentId === null && Array.isArray(raw.links))
      for (const link of raw.links)
        if (typeof link === "string" && ids.has(link) && !links.includes(link)) links.push(link);
    const width = finiteNumber(raw.width) && raw.width > 0 ? { width: raw.width } : {};
    out.push({ id: raw.id, parentId, text, x: raw.x, y: raw.y, ...width, ...(links.length ? { links } : {}) });
  }
  return out;
}

/**
 * The map's summary brackets for the payload. A bracket whose run is gone, whose text is empty or whose arrangement
 * cannot draw it (radial, timeline, fishbone, or a balanced run on both halves) is left out; the map itself keeps it.
 */
function shareSummaries(map: MapDocument): ShareSummaryPayload[] {
  const out: ShareSummaryPayload[] = [];
  const seen = new Set<string>();
  const byId = new Map(map.nodes.map(node => [node.id, node]));
  for (const item of map.canvasItems ?? []) {
    const raw = item as unknown as Record<string, unknown>;
    if (raw.kind !== "summary" || typeof raw.id !== "string" || !raw.id || seen.has(raw.id)) continue;
    if (typeof raw.text !== "string" || typeof raw.parentId !== "string" || !Array.isArray(raw.members)) continue;
    const text = raw.text.trim().slice(0, SHARE_TEXT_LIMIT);
    const parent = byId.get(raw.parentId);
    if (!text || !parent) continue;
    const picked = new Set(raw.members.filter((id): id is string => typeof id === "string"));
    // A topic that follows a text block is not in the row a bracket frames.
    const siblings = map.nodes.filter(node => node.parentId === parent.id && !node.afterTextId);
    const at = siblings.flatMap((node, index) => (picked.has(node.id) ? [index] : []));
    if (!at.length) continue;
    const range = siblings.slice(at[0], at[at.length - 1] + 1);
    const direction = layoutDirectionFor(map.nodes, range[0].id, layoutOf(map).direction);
    let side: ShareSummaryPayload["side"];
    if (direction === "balanced") {
      const middle = parent.x + (parent.width ?? CARD_WIDTH) / 2;
      const halves = new Set(range.map(node => (node.x + (node.width ?? CARD_WIDTH) / 2 < middle ? "left" : "right")));
      if (halves.size !== 1) continue;
      side = halves.has("left") ? "left" : "right";
    } else if (direction === "right" || direction === "left" || direction === "down" || direction === "up")
      side = direction;
    else if (bracketSideFree(direction)) side = "free";
    else continue;
    seen.add(raw.id);
    out.push({ id: raw.id, parentId: parent.id, members: range.map(node => node.id), side, text });
  }
  return out;
}

const finiteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** The cover entry for a node: look values at their default are left out; an unusable frame is left out (the whole picture). */
function shareCover(raw: NonNullable<ShareOptions["covers"]>[string], assets: Record<string, string>) {
  if (!assets[raw.asset]) return undefined;
  const out: ShareCoverPayload = { asset: raw.asset };
  const f = raw.frame;
  if (
    f &&
    [f.x, f.y, f.w, f.h].every(finiteNumber) &&
    f.x >= 0 &&
    f.y >= 0 &&
    f.w > 0 &&
    f.h > 0 &&
    f.x + f.w <= 1.0001 &&
    f.y + f.h <= 1.0001 &&
    !(f.x === 0 && f.y === 0 && f.w === 1 && f.h === 1)
  )
    out.frame = [f.x, f.y, f.w, f.h];
  if (finiteNumber(raw.size) && raw.size >= 0.3 && raw.size < 1) out.size = raw.size;
  if (raw.position === "bottom" || raw.position === "left" || raw.position === "right") out.position = raw.position;
  return out;
}

/** One line of plain text with a length limit; undefined when nothing is left. */
const limitedText = (value: unknown, plain: (text: string) => string): string | undefined =>
  typeof value === "string" ? optionalText(plain(value).replace(/\s+/g, " ").slice(0, SHARE_LABEL_LIMIT)) : undefined;

/** The map's pictures for the payload: annotated images with anchors and relations, and free images (no anchors). The vault path never travels. */
function shareImages(
  map: MapDocument,
  nodeIds: ReadonlySet<string>,
  assetNames: Readonly<Record<string, string>>,
  assets: Record<string, string>,
  plain: (text: string) => string
): ShareImagePayload[] {
  const out: ShareImagePayload[] = [];
  const seen = new Set<string>();
  const rooted = new Set<string>();
  for (const item of map.canvasItems ?? []) {
    const raw = item as unknown as Record<string, unknown>;
    if (
      (raw.kind !== "annotated-image" && raw.kind !== "image") ||
      typeof raw.id !== "string" ||
      !raw.id ||
      seen.has(raw.id)
    )
      continue;
    if (![raw.x, raw.y, raw.w, raw.h].every(finiteNumber)) continue;
    const [x, y, w, h] = [raw.x, raw.y, raw.w, raw.h] as number[];
    if (!(w > 0 && h > 0)) continue;
    seen.add(raw.id);
    const image: ShareImagePayload = {
      id: raw.id,
      x,
      y,
      w,
      h,
      anchors: [],
      ...(raw.kind === "image" ? { free: true as const } : {})
    };
    const asset = assetNames[raw.id];
    if (asset && assets[asset]) image.asset = asset;
    const note = typeof raw.note === "string" ? optionalText(plain(raw.note)) : undefined;
    if (note) image.note = note;
    // A picture's root topic travels only when that topic is in the file and no earlier picture already has it.
    if (
      raw.kind === "annotated-image" &&
      typeof raw.topicId === "string" &&
      nodeIds.has(raw.topicId) &&
      !rooted.has(raw.topicId)
    ) {
      rooted.add(raw.topicId);
      image.topic = raw.topicId;
    }
    const anchorIds = new Set<string>();
    for (const entry of Array.isArray(raw.anchors) ? raw.anchors : []) {
      const anchor = entry as { id?: unknown; at?: { kind?: unknown; x?: unknown; y?: unknown }; note?: unknown };
      if (typeof anchor?.id !== "string" || !anchor.id || anchorIds.has(anchor.id)) continue;
      const at = anchor.at;
      if (!at || at.kind !== "image-2d" || !finiteNumber(at.x) || !finiteNumber(at.y)) continue;
      anchorIds.add(anchor.id);
      const entryOut: ShareAnchorPayload = { id: anchor.id, x: clamp01(at.x), y: clamp01(at.y) };
      const anchorNote = typeof anchor.note === "string" ? optionalText(plain(anchor.note)) : undefined;
      if (anchorNote) entryOut.note = anchorNote;
      image.anchors.push(entryOut);
    }
    const links: NonNullable<ShareImagePayload["links"]> = [];
    for (const relation of Array.isArray(raw.relations) ? raw.relations : []) {
      const { from, to, ring, kind, description } = (relation ?? {}) as {
        from?: unknown;
        to?: unknown;
        ring?: unknown;
        kind?: unknown;
        description?: unknown;
      };
      if (typeof from !== "string" || typeof to !== "string") continue;
      const anchor = anchorIds.has(from) ? from : anchorIds.has(to) ? to : undefined;
      const topic = anchor === from ? to : from;
      if (!anchor || anchorIds.has(topic) || !nodeIds.has(topic)) continue;
      const text = limitedText(description, plain);
      links.push({
        anchor,
        topic,
        ...(ring === true ? { ring: true as const } : {}),
        ...(isOneOf(SHARE_RELATION_KINDS, kind)
          ? { kind, ...(shownEnds(kind, from, to).to === anchor ? { toAnchor: true as const } : {}) }
          : {}),
        ...(text ? { description: text } : {})
      });
    }
    if (links.length) image.links = links;
    out.push(image);
  }
  return out;
}

/** The map's topic relations: a known kind, both ends in the file, not the same topic. The description is plain text. */
function shareRelations(
  map: MapDocument,
  nodeIds: ReadonlySet<string>,
  plain: (text: string) => string
): ShareRelationPayload[] {
  const out: ShareRelationPayload[] = [];
  for (const raw of map.topicRelations ?? []) {
    const { kind, from, to, description } = (raw ?? {}) as unknown as Record<string, unknown>;
    if (!isOneOf(SHARE_RELATION_KINDS, kind) || typeof from !== "string" || typeof to !== "string") continue;
    if (from === to || !nodeIds.has(from) || !nodeIds.has(to)) continue;
    const text = limitedText(description, plain);
    out.push({ kind, from, to, ...(text ? { description: text } : {}) });
  }
  return out;
}

const ATTACHMENT_NAME = /^[A-Za-z0-9_-]{1,100}$/;

/** The file list: a safe name, the file name without any folder, a non-negative size; `asset` only when the bytes really are in `assets` with the opaque prefix. */
function shareAttachments(
  raw: ShareOptions["attachments"],
  assets: Record<string, string>,
  includeDetail: boolean,
  plain: (text: string) => string
): ShareAttachmentPayload[] {
  if (!includeDetail || !raw) return [];
  const out: ShareAttachmentPayload[] = [];
  for (const item of raw) {
    if (!ATTACHMENT_NAME.test(item.name) || out.some(each => each.name === item.name)) continue;
    const file = plain(item.file.split(/[\\/]/).pop() ?? "").slice(0, 200);
    if (!file) continue;
    const size = Number.isFinite(item.size) && item.size > 0 ? Math.floor(item.size) : 0;
    const data = assets[item.name];
    out.push({
      name: item.name,
      file,
      size,
      ...(typeof data === "string" && data.startsWith(SHARE_ATTACHMENT_DATA_PREFIX) ? { asset: item.name } : {})
    });
  }
  return out;
}

/** The map's boundary frames: members the file does not carry are left out; a frame left with no member is not written. */
function shareBoundaries(
  map: MapDocument,
  present: ReadonlySet<string>,
  plain: (text: string) => string
): ShareBoundaryPayload[] {
  const out: ShareBoundaryPayload[] = [];
  const seen = new Set<string>();
  for (const item of map.canvasItems ?? []) {
    const raw = item as unknown as Record<string, unknown>;
    if (raw.kind !== "boundary" || typeof raw.id !== "string" || !raw.id || seen.has(raw.id)) continue;
    if (!Array.isArray(raw.members)) continue;
    const members = [...new Set(raw.members.filter((id): id is string => typeof id === "string" && present.has(id)))];
    if (!members.length) continue;
    seen.add(raw.id);
    const label = limitedText(raw.label, plain);
    out.push({ id: raw.id, members, ...(label ? { label } : {}) });
  }
  return out;
}

/**
 * Builds the share payload. An old AIM map shares like any map: the payload is a whitelist of node fields, so it never
 * carries `aim` or an `aim*` field.
 */
export function buildSharePayload(
  map: MapDocument,
  notesById: Readonly<Record<string, ShareNoteInput | undefined>>,
  options: ShareOptions
): SharePayload {
  // Pictures travel only with the notes and only when images are on (decision #3); an asset must really be in the file.
  const withImages = options.includeImages && options.includeDetail;
  const assets: Record<string, string> = options.includeImages ? { ...options.assets } : {};
  const nodes: ShareNodePayload[] = map.nodes.map(node => {
    const note = notesById[node.id];
    const fallbackTitle = node.path.split("/").pop()?.replace(/\.md$/i, "") ?? node.id;
    const out: ShareNodePayload = {
      id: node.id,
      parentId: node.parentId,
      x: node.x,
      y: node.y,
      collapsed: node.collapsed,
      status: note?.status === "completed" ? "completed" : "idea",
      title: note?.title || fallbackTitle,
      summary: note?.summary ?? ""
    };
    if (node.width !== undefined && clampCardWidth(node.width) !== undefined && node.width !== CARD_WIDTH)
      out.width = clampCardWidth(node.width);
    if (node.height !== undefined && clampCardHeight(node.height) !== undefined)
      out.height = clampCardHeight(node.height);
    const ringHeight = options.ringHeights?.[node.id];
    if (typeof ringHeight === "number" && Number.isFinite(ringHeight) && ringHeight >= 1 && ringHeight <= 20000)
      out.ringHeight = Math.round(ringHeight);
    if (isOneOf(SHARE_NODE_KINDS, note?.kind)) out.kind = note.kind;
    if (isOneOf(SHARE_NODE_SHAPES, note?.shape)) out.shape = note.shape;
    if (
      out.kind === "hypothesis" &&
      isOneOf(HYPOTHESIS_LEANINGS, note?.leaning) &&
      isOneOf(HYPOTHESIS_STRENGTHS, note?.strength)
    ) {
      out.leaning = note.leaning;
      out.strength = note.strength;
    }
    if (note?.trust) out.trust = note.trust;
    if (note?.uncheckedPoints) out.uncheckedPoints = true;
    if (note?.unsourced !== undefined) out.unsourced = note.unsourced;
    if (note?.outOfBook) out.outOfBook = note.outOfBook;
    if (note?.depth && options.includeDetail) out.depth = note.depth;
    const markers = readTopicMarkers({ "topic-markers": note?.markers });
    if (markers.length) out.markers = markers;
    const color = readTopicColor({ "topic-color": note?.color });
    if (color) out.color = color;
    const style = readTopicStyle({ "topic-style": note?.style });
    if (style.length) out.style = style;
    const links = readTopicLinks({ "topic-links": note?.links });
    if (links.length) out.links = links;
    if (options.includeDetail) {
      if (note?.detailHtml?.trim()) out.detailHtml = note.detailHtml;
      if (note?.previewHtml?.trim()) out.previewHtml = note.previewHtml;
    }
    const tones = shareToneTexts(note?.tones, options.includeDetail);
    if (tones) out.tones = tones;
    const branch = branchDirectionOf(node);
    if (branch) out.layout = { direction: branch };
    if (!node.parentId && (node.treeKind === "analysis" || node.treeKind === "book")) out.treeKind = node.treeKind;
    const coverEntry = withImages ? options.covers?.[node.id] : undefined;
    const cover = coverEntry ? shareCover(coverEntry, assets) : undefined;
    if (cover) out.cover = cover;
    const previewCover = withImages ? options.previewCovers?.[node.id] : undefined;
    if (previewCover && assets[previewCover.asset]) out.previewCover = previewCover;
    return out;
  });
  const textNodes = shareTextNodes(map);
  // Only a follower whose text block is in the payload on the same parent keeps the link; anything else is a direct child.
  const textParent = new Map(textNodes.map(text => [text.id, text.parentId]));
  for (const out of nodes) {
    const textId = map.nodes.find(node => node.id === out.id)?.afterTextId;
    if (typeof textId === "string" && out.parentId !== null && textParent.get(textId) === out.parentId)
      out.afterTextId = textId;
  }
  const summaries = shareSummaries(map);
  const refs = shareRefs(map, options.refTitles ?? {}, options.plainText ?? (text => text));
  const stored = layoutOf(map);
  const images = shareImages(
    map,
    new Set(map.nodes.map(node => node.id)),
    withImages ? (options.imageAssets ?? {}) : {},
    assets,
    options.plainText ?? (text => text)
  );
  const plain = options.plainText ?? ((text: string) => text);
  const nodeIds = new Set(map.nodes.map(node => node.id));
  const relations = shareRelations(map, nodeIds, plain);
  const boundaries = shareBoundaries(
    map,
    new Set([...nodeIds, ...images.map(image => image.id), ...textNodes.map(text => text.id)]),
    plain
  );
  const attachments = shareAttachments(options.attachments, withImages ? assets : {}, options.includeDetail, plain);
  return {
    format: SHARE_FORMAT,
    version: SHARE_VERSION,
    title: options.bookTitle?.trim() || map.title,
    language: options.language,
    exportedAt: options.exportedAt,
    source: { vamVersion: options.vamVersion, mapId: map.id },
    viewport: { x: map.viewport.x, y: map.viewport.y, zoom: map.viewport.zoom, ...options.canvas },
    ...(options.treeAreas ? { treeAreas: true as const } : {}),
    ...(options.previewScale && options.previewScale !== 120 ? { previewScale: options.previewScale } : {}),
    nodes,
    ...(options.tones?.length ? { tones: options.tones } : {}),
    ...(textNodes.length ? { textNodes } : {}),
    ...(summaries.length ? { summaries } : {}),
    ...(refs.length ? { refs } : {}),
    ...(stored.direction !== "right" || stored.spacing ? { layout: stored } : {}),
    ...(images.length ? { images } : {}),
    ...(relations.length ? { relations } : {}),
    ...(boundaries.length ? { boundaries } : {}),
    ...(attachments.length ? { attachments } : {}),
    ...(options.includeDetail && options.bookOpen ? { book: { open: options.bookOpen } } : {}),
    assets
  };
}

/** JSON for the `<script type="application/json">` block. Every `<` is escaped so `</script>` and `<!--` cannot occur. */
export function serializeShareJson(payload: SharePayload): string {
  return JSON.stringify(payload)
    .replace(/</g, "\\u003c")
    .replace(/[\u2028\u2029]/g, ch => (ch === "\u2028" ? "\\u2028" : "\\u2029"));
}

export type SizeClass = "ok" | "warn" | "large";
/** warn above 10 MB, large above 20 MB (thresholds injectable for tests). */
export function classifySize(
  bytes: number,
  thresholds: { warn: number; large: number } = {
    warn: SHARE_SIZE_WARN_BYTES,
    large: SHARE_SIZE_SUGGEST_NO_IMAGES_BYTES
  }
): SizeClass {
  if (bytes > thresholds.large) return "large";
  if (bytes > thresholds.warn) return "warn";
  return "ok";
}

/** Scales (width, height) down so the longest edge is at most `max`; never upscales. */
export function fitWithin(
  width: number,
  height: number,
  max: number = SHARE_IMAGE_MAX_EDGE
): { width: number; height: number } {
  if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height))
    throw new RangeError("Image dimensions must be positive.");
  const longest = Math.max(width, height);
  if (longest <= max) return { width: Math.round(width), height: Math.round(height) };
  const scale = max / longest;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
