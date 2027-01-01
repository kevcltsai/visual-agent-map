import {
  Component,
  FileSystemAdapter,
  loadMermaid,
  MarkdownRenderer,
  normalizePath,
  sanitizeHTMLToDom,
  type App,
  type TFile
} from "obsidian";
import type { MapDocument, MapNode } from "../../map-model";
import type { PictureFetch } from "../../core/steps/book-pipeline/image-fit-check";
import type { Note } from "../../repository";
import { translate } from "../../i18n";
import { createAssetRegistry, cleanShareMarkdown } from "./share-clean";
import { mapTextsOf, translatePayload } from "./share-map-texts";
import { anchorEmbeddedFiles, extractEmbedContent, isManagedShareEmbed, shareNoteMarkdown } from "./share-embeds";
import { classifyShareTarget, markdownProtectedRanges, normalizeNewlines } from "./share-code";
import { encodeShareImage, SHARE_COVER_MAX_EDGE, SHARE_COVER_WEBP_QUALITY } from "./share-picture";
import { figureBeside } from "../../core/live-figure-files";
import { DARK_ASSET } from "./viewer/image-data";
import type { MapTones } from "../visual-map/plain-texts";
import { carriedTones, renderTones, shareTones } from "./share-tones";
import { onlyPicturesOf, previewCovers, PREVIEW_COVER_EDGE, previewMarkdown, type PreviewCover } from "./share-preview";
import { MERMAID_UNIT, watchDrawnDiagrams } from "./share-drawn-diagrams";
import { applyNodeLinks } from "./share-node-links";
import { replaceMediaWithLinks } from "./share-media";
import {
  type Formula,
  collectFormulas,
  FORMULA_SLOT,
  mathFromLatex,
  MATHML_NS,
  MATH_NOTE_CLASS,
  MATH_SOURCE_CLASS
} from "./share-math";
import {
  assertCurrent,
  StaleBuildError,
  assetNamesInHtml,
  type AttachTranslationsOptions,
  leakCategoriesInTranslation,
  omitAssetImages,
  type RebuildDom,
  pause,
  plainWikilinks,
  renderedLeakCategories,
  resolveRelative,
  scopeCountsToMode,
  type BuildTicket
} from "./share-build";
import {
  countLocalReferences,
  dropHiddenContent,
  pickMermaidFallbackSource,
  scrubMermaidSvg,
  scrubShareTree,
  unwrapLocalLinks,
  bytesToBase64,
  fileNamesInHtml
} from "./share-dom";
import {
  buildSharePayload,
  SHARE_ATTACHMENT_DATA_PREFIX,
  SHARE_ATTACHMENT_MAX_BYTES,
  type ShareCanvas,
  type ShareLanguage,
  type ShareOriginalLanguage,
  type SharePayload,
  type ShareNoteInput,
  type ShareToneText
} from "./share-format";
import { renderEbookHtml, renderEbookShell, renderShareHtml, renderShareShell, serializeEbookJson } from "./share-html";
import { withLevels } from "./share-levels";
import { bookKindOfSource, bookLeftOutIds, illustratedBookTitle, isIllustratedBook, sharedAsBook } from "./share-book";
import { toEbookPayload, withoutMapPoints, type EbookPayload } from "./share-ebook-format";
import { ebookViewerUiFor } from "./share-ebook-text";
import {
  forbiddenStringsFor,
  scanForLeaks,
  scanPayloadForLeaks,
  leakExcerpt,
  leakExcerpts,
  type ForbiddenString,
  type LeakCategory
} from "./share-leak-scan";
import { RECORDS_SUBPATH } from "../../core/map-chat-records";
import { cardLook, hasTreeAreas, outOfBook, shownSummary, type ShownMarks } from "./share-card-look";
import { externalForbiddenPaths, loadExternalSources } from "../visual-map/external-sources";
import { shareViewerUiFor } from "./share-viewer-text";
import type { ShareTranslateDiagram, ShareTranslateSource } from "./share-translate-service";
import { figuresOf, pictureRefs, withoutFigures, type FigureProblem } from "./share-image-check";
import { cleanBookForReader } from "./share-reader-clean";
import { topLevelSvgs } from "./share-translate-segments";
import { withoutPlanRegions } from "../../core/research-plan-region";
import {
  embedWebImages,
  sniffRasterMime,
  WEB_ASSET_PREFIX,
  WEB_IMAGE_MAX_BYTES,
  WEB_IMAGE_TIMEOUT_MS,
  WEB_IMAGES_MAX_TOTAL_BYTES,
  webImageAddress,
  webImageSources
} from "./share-web-images";

/** Everything the exporter reads from the open map. A snapshot: later edits to the map do not change an export in progress. */
export interface ShareSource extends ShownMarks {
  map: MapDocument;
  notes: ReadonlyMap<string, Note>;
  /** topic id -> vault path of the card's cover picture (`topic-cover`); the cover is part of what the card shows, so it travels with the note. */
  covers?: ReadonlyMap<string, string>;
  /** The topics in `covers` whose cover the owner chose; the others were placed by a book run. */
  ownCovers?: ReadonlySet<string>;
  /** topic id -> how the card shows its cover (frame, size, position), for the topics in `covers`. Absent means the default look. */
  coverLooks?: ReadonlyMap<
    string,
    { frame?: { x: number; y: number; w: number; h: number } | null; size?: number; position?: string }
  >;
  /** topic id -> the picture the map shows in the preview of a card (hover-card.ts), with its credit. */
  previewCovers?: ReadonlyMap<string, PreviewCover>;
  /** The size the maker reads previews at (設定 → 預覽大小). */
  previewScale?: number;
  /** The tone tabs beside the trees and what they hold. */
  tones?: MapTones;
  /** topic id -> how many cover or preview pictures its note names that are gone from the vault: the dialog counts them as unreadable. */
  lostPictures?: ReadonlyMap<string, number>;
  /** ring member topic id -> its rendered card height in the map; the viewer solves the ring with it. Absent for maps without rings. */
  ringHeights?: ReadonlyMap<string, number>;
  /** reference id -> the original's title read when the share dialog opened, null when it could not be used. Titles only. */
  refTitles?: ReadonlyMap<string, string | null>;
  /** The size of the map's canvas when the share dialog opened: with the map's own place and zoom it says what was on screen. */
  canvas?: ShareCanvas;
  /** Vault path of the map file (only used to build the leak scan's forbidden strings; never written out). */
  mapPath: string;
  /** Set when the source was cut down to one tree (core/share-trees.ts): the whole map and notes, for card embeds and the leak scan. */
  whole?: { map: MapDocument; notes: ReadonlyMap<string, Note> };
  /** The whole of a map with several trees: always shared as a mind map, also when one of the trees is a book. */
  everyTree?: true;
}
/** The two layouts of an illustrated book's share: the mind-map file or the ebook file. */
export type ShareLayout = "map" | "ebook";
export interface ShareOptionsInput {
  includeDetail: boolean;
  includeImages: boolean;
  /** Passed on only when the map is an illustrated book; ignored for any other map. */
  bookOpen?: "read" | "map";
  /** The user has seen every place that names an AI model and shares it all the same. Every other check stays. */
  allowModelNames?: boolean;
  /** Illustrated book only: "map" writes the mind-map share (opens on the map), "ebook" the ebook file. Takes the place of `bookOpen` when given. */
  layout?: ShareLayout;
}

/**
 * The distinct web pictures (`<img src="https://…">`) the cards' notes link to, in every language the file carries: the file does not
 * carry them, a reader needs a connection.
 */
export function webImageCount(
  nodes: readonly { detailHtml?: string; translations?: Record<string, { detailHtml?: string }> }[]
): { webImages?: number } {
  const urls = new Set<string>();
  for (const node of nodes)
    for (const html of [node.detailHtml, ...Object.values(node.translations ?? {}).map(one => one.detailHtml)])
      for (const match of html?.matchAll(/<img\b[^>]*\ssrc="(https:\/\/[^"]+)"/g) ?? []) urls.add(match[1]);
  return urls.size ? { webImages: urls.size } : {};
}

export type ShareProgress =
  | { phase: "render"; done: number; total: number }
  | { phase: "images"; done: number; total: number }
  | { phase: "assemble"; done: number; total: number };

export interface ShareBuildResult {
  /** The book's kind is on its root but this version cannot read it: the file is made as a plain illustrated book and the dialog says so. */
  bookKindUnreadable?: true;
  payload: SharePayload;
  /** The finished file text; absent when the leak gate blocked it. */
  html?: string;
  bytes: number;
  /** `images`: the pictures the file carries; `webImages`: the distinct web pictures it only links to (absent when none). */
  counts: { topics: number; notesWithContent: number; images: number; webImages?: number };
  /** Categories only, never the matched text. Empty means the gate passed. */
  leakCategories: LeakCategory[];
  /** The topics whose own text set off the gate, with the text around the hit, so the user knows what to fix. Shown in the dialog only. */
  leakTopics: { title: string; excerpt?: string }[];
  /** Set when names of AI models are all the gate found, allowed or not: every place, for the user to decide. */
  modelNames?: ModelNamePlace[];
  failedImages: number;
  /** Diagrams left as source text because they did not draw in time. */
  mermaidUndrawn: number;
  /** Diagrams left as source text because the vault has not allowed Mermaid. */
  mermaidBlocked: number;
}

/** `map`: in the texts of the map itself (its title, frames, pictures), not in a card. */
export interface ModelNamePlace {
  title: string;
  excerpt?: string;
  map?: true;
}

/** Every place of the file that names an AI model a card was written with. */
function modelNamePlaces(payload: SharePayload, forbidden: readonly ForbiddenString[]): ModelNamePlace[] {
  const names = forbidden.filter(item => item.category === "model-name");
  const { nodes, ...rest } = payload;
  const placesIn = (part: unknown, place: ModelNamePlace): ModelNamePlace[] =>
    leakExcerpts(part, names, 40).map(excerpt => (excerpt ? { ...place, excerpt } : place));
  const own: ModelNamePlace = { title: payload.title, map: true };
  const places = [...placesIn(rest, own), ...nodes.flatMap(node => placesIn(node, { title: node.title }))];
  return places.length ? places : [own];
}

const payloadNodeIds = (nodes: readonly { id: string }[]): string[] => nodes.map(node => node.id);

/** A licence problem of a picture inside an embedded note: `index` continues the card's own picture numbers (see readEmbeds). */
export interface EmbeddedFigure {
  id: string;
  index: number;
  alt: string;
  host: string;
  problem: FigureProblem;
  note: string;
}

interface RenderedNote {
  html: string;
  /** What the preview of the card shows. */
  preview?: string;
  /** The same card in the tone tabs of its tree. */
  tones?: Record<string, ShareToneText>;
  /** Diagrams in the final html: the place among its top-level `<svg>` elements and the source the renderer showed. */
  diagrams: ShareTranslateDiagram[];
  /** Drawn diagrams in the final html whose source was not captured: a translation cannot redraw them (they keep their original drawing). */
  diagramsUnsourced: number;
  /** Links in the renderer's output (before sanitizing) that lead outside the page; above 0 blocks a file with notes. */
  localRefs: number;
  attachments: string[];
  /** The pictures the card's texts show by themselves (note, preview, tone tabs): without the cover the exporter puts on top. */
  ownPictures: string[];
  /** Names of the file cards (not pictures) the final html carries. */
  files: string[];
  mermaidUndrawn: number;
  mermaidBlocked: number;
}
interface ExporterConfig {
  vamVersion: string;
  language: ShareLanguage;
  /** Per-note wait for Mermaid diagrams. */
  mermaidTimeoutMs?: number;
  /** Vault-relative folders VAM keeps its own files in; a path under one blocks the file (see ShareVaultInfo). */
  internalFolders?: readonly string[];
  now?: () => Date;
  /** Parses and serializes note HTML to rebuild compact translations; defaults to the platform's DOMParser. */
  rebuildDom?: RebuildDom;
  /** The picture transport (main.ts pictureFetch: no automatic redirect, no private address, size cap while streaming). Absent: web pictures stay links. */
  fetchWebImage?: PictureFetch;
  /** How long one web picture may take to download. */
  webImageTimeoutMs?: number;
  /** The book is only shown to its owner inside VAM (book-reader-html.ts); such an exporter never writes a file. */
  ownReading?: boolean;
}

type ImageSize = "full" | "cover" | "preview";
/** Longest edge and quality (encodeShareImage) for each; `full` takes that function's own. */
const IMAGE_SIZES: Record<ImageSize, [edge?: number, quality?: number]> = {
  full: [],
  cover: [SHARE_COVER_MAX_EDGE, SHARE_COVER_WEBP_QUALITY],
  preview: [PREVIEW_COVER_EDGE]
};

/** downloadWebImage: the picture stays a link this time, and the next build asks again. */
const RETRY_WEB_IMAGE = Symbol("retry");

const platformRebuildDom: RebuildDom = {
  parse: html => new DOMParser().parseFromString(html, "text/html").body,
  serialize: root => root.innerHTML,
  createDiv: () => createDiv()
};

/** The map folder's subfolder that holds map and topic chat records (RECORDS_SUBPATH, TOPIC_CHAT_SUBPATH). */
const MAP_CHATS_FOLDER = RECORDS_SUBPATH.split("/")[0];

const IMAGE_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  avif: "image/avif"
};

/** Pictures converted at the same time; more would hold that many decoded pictures in memory. */
const IMAGES_AT_ONCE = 3;

const topLevelMermaid = (host: HTMLElement): HTMLElement[] =>
  Array.from(host.querySelectorAll<HTMLElement>(MERMAID_UNIT)).filter(
    unit => !unit.parentElement?.closest(MERMAID_UNIT)
  );
const isBlocked = (unit: HTMLElement): boolean => unit.classList.contains("is-guarded");
const drawnSvg = (unit: HTMLElement): SVGSVGElement | null =>
  isBlocked(unit) ? null : unit.matches(".mermaid") ? unit.querySelector("svg") : unit.querySelector(".mermaid svg");
/** Source-carrying code blocks that Obsidian has not turned into a diagram (yet). */
const undrawnCodeBlocks = (host: HTMLElement): number =>
  Array.from(host.querySelectorAll("pre > code.language-mermaid")).filter(code => !code.closest(".is-guarded")).length;

/**
 * Where each drawn diagram ended up in the final note html: `svgIndex` is its order among the html's top-level `<svg>`
 * elements (a note's own `<svg>` counts too), `texts` runs parallel to `diagrams`. A diagram without a source, or one
 * the cleaning removed, is left out (it keeps its original drawing).
 */
export function placeDiagrams(
  finalSvgs: readonly Element[],
  diagrams: readonly Element[],
  texts: readonly string[]
): ShareTranslateDiagram[] {
  const placed: ShareTranslateDiagram[] = [];
  diagrams.forEach((diagram, index) => {
    const svgIndex = finalSvgs.indexOf(diagram);
    const source = texts[index];
    if (svgIndex >= 0 && source) placed.push({ svgIndex, source });
  });
  return placed;
}

/** The source a diagram's own DOM still carries (guard source, an undrawn code block, or the text of an unfinished `.mermaid`). */
const domDiagramSource = (unit: HTMLElement): string =>
  pickMermaidFallbackSource([
    unit.querySelector(".mermaid-guard-source code")?.textContent,
    unit.matches("code.language-mermaid")
      ? unit.textContent
      : unit.querySelector("pre > code.language-mermaid")?.textContent,
    unit.matches(".mermaid") && !unit.children.length ? unit.textContent : null
  ]);

type MermaidRender = (id: string, text: string, ...rest: unknown[]) => unknown;
type MermaidLike = { render?: MermaidRender };

/**
 * One capture's record of the diagram sources Mermaid was asked to draw, keyed by the id it gives each SVG. Ids are
 * Mermaid's own counter, not something this file guarantees to be unique across notes, so an id that was drawn from two
 * different sources is ambiguous: it is dropped, and that diagram keeps its original drawing instead of being matched
 * to another note's source.
 */
class MermaidCaptureScope {
  readonly sources = new Map<string, string>();
  private readonly ambiguous = new Set<string>();
  record(id: string, text: string): void {
    if (this.ambiguous.has(id)) return;
    const known = this.sources.get(id);
    if (known === undefined) this.sources.set(id, text);
    else if (known !== text) {
      this.sources.delete(id);
      this.ambiguous.add(id);
    }
  }
}

// One wrapper on Obsidian's shared Mermaid object for the whole plugin, however many builds overlap: each capture
// registers its own scope, and the original `render` is put back when the last scope leaves (or the plugin unloads).
const captureScopes = new Set<MermaidCaptureScope>();
let installedWrapper: { mermaid: MermaidLike; original: MermaidRender; wrapped: MermaidRender } | null = null;
let installing: Promise<void> | null = null;

function uninstallWrapper(): void {
  const current = installedWrapper;
  if (!current) return;
  // If something else wrapped `render` on top of ours, ours stays in its chain (a passthrough with no scopes) and is reused.
  if (current.mermaid.render === current.wrapped) {
    current.mermaid.render = current.original;
    installedWrapper = null;
  }
}

async function installWrapper(): Promise<void> {
  if (installedWrapper) return;
  installing ??= (async () => {
    try {
      const mermaid = (await loadMermaid()) as MermaidLike;
      const original = mermaid.render;
      if (typeof original === "function" && !installedWrapper) {
        const wrapped = function (this: unknown, id: string, text: string, ...rest: unknown[]): unknown {
          if (typeof id === "string" && typeof text === "string")
            for (const scope of captureScopes) scope.record(id, text);
          return original.call(this, id, text, ...rest);
        };
        mermaid.render = wrapped;
        installedWrapper = { mermaid, original, wrapped };
      }
    } catch {
      // Without Mermaid nothing is drawn either; the diagrams keep what they have.
    } finally {
      installing = null;
    }
    // Every capture left (or the plugin unloaded) while Mermaid was loading.
    if (!captureScopes.size) uninstallWrapper();
  })();
  await installing;
}

/**
 * A drawn diagram's SVG does not carry its source, and the renderer shows a finished diagram in one step, so the source
 * is taken from the call that drew it: while a note renders, Mermaid's `render(id, text)` is wrapped to note each call's
 * text under the id it gives the SVG. The source is then matched to the diagram by that id (the DOM's own id, never a
 * Markdown position), so a fence hidden in a comment cannot shift it. If Mermaid is not available, no source is
 * known and the diagrams keep their original drawing (D-2026-10-116). `restore()` is safe to call more than once.
 */
export async function captureMermaidSources(): Promise<{ sources: Map<string, string>; restore(): void }> {
  const scope = new MermaidCaptureScope();
  captureScopes.add(scope);
  try {
    await installWrapper();
  } catch {
    // installWrapper does not throw; kept so a capture can never fail a build.
  }
  return {
    sources: scope.sources,
    restore: (): void => {
      captureScopes.delete(scope);
      if (!captureScopes.size && !installing) uninstallWrapper();
    }
  };
}

/** Plugin unload: puts Mermaid's original `render` back whatever builds are still running and forgets what they noted. */
export function releaseMermaidCapture(): void {
  captureScopes.clear();
  if (!installing) uninstallWrapper();
}

export class ShareExporter {
  private readonly rendered = new Map<string, RenderedNote>();
  /** name -> data URL, or null when the file could not be read or decoded. */
  private readonly images = new Map<string, string | null>();
  /** The names of `images` that the file shows now; null before the pictures were read. The dark picture of a figure is `<name>-dark`. */
  private shownImages: ReadonlySet<string> | null = null;
  /** A web picture's `src` value (as the note HTML writes it) -> its asset name and data URL; null when it stays a web link. */
  private readonly webImages = new Map<string, { name: string; data: string } | null>();
  /** Bytes of the web pictures downloaded so far (WEB_IMAGES_MAX_TOTAL_BYTES). */
  private webBytes = 0;
  private readonly registry = createAssetRegistry();
  private readonly ownerPath = new Map<string, string>();
  /** File name (`file-N`) -> the vault file a card stands for (null: not found or not shareable) and its size. Names are shared across the notes of one export. */
  private readonly files = new Map<string, { path: string | null; file: string; size: number }>();
  private readonly fileNames = new Map<string, string>();
  /** topic id -> the licence problems of the pictures its embedded notes show (numbered after the card's own pictures). */
  private readonly embeddedFigures = new Map<string, EmbeddedFigure[]>();
  /** topic id -> the vault files of the pictures left out of its embedded notes. */
  private readonly embeddedLeftOut = new Map<string, string[]>();
  /** File name -> `data:application/octet-stream;base64,…`, or null when it is too big or could not be read. */
  private readonly fileData = new Map<string, string | null>();
  /** topic id -> asset name of its cover picture; annotated image id -> asset name of its picture (set by ensureImages). */
  private readonly coverNames = new Map<string, string>();
  private readonly imageNames = new Map<string, string>();
  private readonly previewNames = new Map<string, string>();
  /** The pictures only a preview shows: kept small. */
  private readonly smallImages = new Set<string>();
  /** Pictures the file shows as a cover and nowhere else. */
  private readonly coverImages = new Set<string>();
  /** How each picture in `images` was converted: leaving a picture out, or taking it back, can change that. */
  private readonly imageSizes = new Map<string, ImageSize>();
  /** topic id -> how many pictures its embedded notes name that the vault does not have (they become plain text). */
  private readonly lostEmbedded = new Map<string, number>();
  private readonly component = new Component();
  private container: HTMLElement | null = null;
  private disposed = false;
  private forbidden: ForbiddenString[] | null = null;
  private shellText: { key: string; text: string } | null = null;
  private ebookShellText: { key: string; text: string } | null = null;
  /** topic id -> indexes of the note's pictures the user chose to leave out of the file (the note itself is never changed). */
  private dropped = new Map<string, ReadonlySet<number>>();

  constructor(
    private readonly app: App,
    private readonly source: ShareSource,
    private readonly config: ExporterConfig
  ) {
    this.component.load();
  }

  /** The pictures of embedded notes with a licence problem, known once the notes have been read (the dialog adds them to its check). */
  embeddedFigureProblems(): EmbeddedFigure[] {
    return [...this.embeddedFigures.values()].flat();
  }

  /** The vault file a reference points at, written as the author's link or as a path relative to `fromPath`'s folder. */
  private locateFile(ref: string, fromPath: string): TFile | null {
    const folder = fromPath.split("/").slice(0, -1).join("/");
    const relative = resolveRelative(folder, ref);
    const candidates = [
      this.app.metadataCache.getFirstLinkpathDest(ref, fromPath)?.path,
      relative ? normalizePath(relative) : undefined
    ];
    for (const path of candidates) {
      const file = path ? this.app.vault.getFileByPath(path) : null;
      if (file) return file;
    }
    return null;
  }

  /** Leaves the chosen pictures (topic id -> picture indexes, see share-image-check) out of the file; the topics whose choice changed render again. */
  dropFigures(choice: ReadonlyMap<string, ReadonlySet<number>>): void {
    const same = (a: ReadonlySet<number> | undefined, b: ReadonlySet<number> | undefined): boolean =>
      (a?.size ?? 0) === (b?.size ?? 0) && [...(a ?? [])].every(index => b?.has(index));
    for (const id of new Set([...this.dropped.keys(), ...choice.keys()]))
      if (!same(this.dropped.get(id), choice.get(id))) this.rendered.delete(id);
    this.dropped = new Map(choice);
  }

  /** Removes the hidden render container and stops everything the render started. Later results are dropped. */
  dispose(): void {
    this.disposed = true;
    this.component.unload();
    this.container?.remove();
    this.container = null;
    this.rendered.clear();
    this.images.clear();
    this.webImages.clear();
    this.files.clear();
    this.fileNames.clear();
    this.fileData.clear();
  }

  private host(): HTMLElement {
    if (!this.container) {
      this.container = activeDocument.body.createDiv({
        cls: "vam-share-render-host markdown-preview-view markdown-rendered"
      });
      this.container.setAttribute("aria-hidden", "true");
    }
    return this.container;
  }

  /** Link target (path without .md, file name, or title) -> card id; a name two cards share is left out, so a link never goes to the wrong card. */
  private nodeIds(): Map<string, string> {
    const found = new Map<string, string | null>();
    const add = (key: string, id: string): void => {
      found.set(key, found.has(key) && found.get(key) !== id ? null : id);
    };
    for (const node of this.source.map.nodes) {
      const title = this.source.notes.get(node.id)?.title;
      if (!title) continue;
      add(node.path.replace(/\.md$/i, ""), node.id);
      add(node.path.split("/").pop()?.replace(/\.md$/i, "") ?? node.path, node.id);
      add(title, node.id);
    }
    const out = new Map<string, string>();
    for (const [key, id] of found) if (id) out.set(key, id);
    return out;
  }

  private titles(): Map<string, string> {
    const titles = new Map<string, string>();
    for (const node of this.source.map.nodes) {
      const title = this.source.notes.get(node.id)?.title;
      if (!title) continue;
      titles.set(node.path.replace(/\.md$/i, ""), title);
      titles.set(node.path.split("/").pop()?.replace(/\.md$/i, "") ?? node.path, title);
      titles.set(title, title);
    }
    return titles;
  }

  /** The pictures of a note that stay out of the file: those its owner left out, in a book as on a map. */
  private leftOut(id: string): ReadonlySet<number> {
    return this.dropped.get(id) ?? new Set<number>();
  }
  /** The vault files of the pictures left out of a card's note and of the notes embedded in it. */
  private leftOutFiles(node: MapNode): string[] {
    const raw = shareNoteMarkdown(this.source.notes.get(node.id));
    return [...this.filesOf(raw, this.leftOut(node.id), node.path), ...(this.embeddedLeftOut.get(node.id) ?? [])];
  }
  /** The card's cover; none when the same picture was left out of its note. */
  private coverOf(node: MapNode): string | undefined {
    const cover = this.source.covers?.get(node.id);
    return cover && !this.leftOutFiles(node).includes(cover) ? cover : undefined;
  }
  private filesOf(text: string, indexes: ReadonlySet<number>, fromPath: string): string[] {
    return pictureRefs(text, indexes).flatMap(ref => this.locateFile(ref, fromPath)?.path ?? []);
  }

  /**
   * The Markdown a topic renders from: its detail with the cover picture on top (a cover lives in the note's front
   * matter, not in the detail). A cover the detail already embeds is not shown twice. Empty when there is neither.
   */
  private renderSource(id: string): string {
    const { cover, detail } = this.sourceParts(id);
    return cover ? `![[${cover}]]\n\n${detail}` : detail;
  }
  /** `cover`: the picture to put on top, when the detail does not name it itself. */
  private sourceParts(id: string): { cover?: string; detail: string } {
    const raw = shareNoteMarkdown(this.source.notes.get(id));
    const book = isIllustratedBook(this.source);
    const kept = withoutFigures(raw, this.leftOut(id));
    const detail = book ? cleanBookForReader(kept) : kept;
    const node = this.source.map.nodes.find(item => item.id === id);
    const cover = node && this.coverOf(node);
    if (!cover) return { detail };
    const base = cover.split("/").pop() ?? cover;
    return detail.includes(cover) || detail.includes(base) ? { detail } : { cover, detail };
  }

  /** Renders every note's detail once; later builds reuse the result. */
  async ensureRendered(ticket: BuildTicket, onProgress: (progress: ShareProgress) => void): Promise<void> {
    const book = isIllustratedBook(this.source);
    const previewOf = (id: string): ReturnType<typeof previewMarkdown> =>
      previewMarkdown(this.source.notes.get(id), book);
    const texts = this.source.tones?.texts;
    const says = (id: string): boolean => !!(this.renderSource(id) || previewOf(id) || texts?.has(id));
    const shown = this.source.map.nodes.filter(node => says(node.id));
    const nodes = shown.filter(node => !this.rendered.has(node.id));
    const total = shown.length;
    let done = total - nodes.length;
    const titles = this.titles();
    const nodeIds = this.nodeIds();
    for (const node of nodes) {
      assertCurrent(ticket);
      onProgress({ phase: "render", done, total });
      const own = shareNoteMarkdown(this.source.notes.get(node.id));
      const embeds = await this.readEmbeds(this.renderSource(node.id), node.path, node.id, figuresOf(own).length);
      assertCurrent(ticket);
      const detail = this.renderSource(node.id); // Read again: only now is it known whether the cover is a picture left out.
      const result = await this.renderOne(detail, titles, nodeIds, embeds, node.path, ticket);
      assertCurrent(ticket);
      const draw = async (text: string): Promise<string> => {
        const drawn = await this.renderOne(text, titles, nodeIds, new Map(), node.path, ticket);
        assertCurrent(ticket);
        // One file can be written in two ways (with its folder or without): the file decides, not the reference.
        const refs = new Map(this.registry.entries().map(item => [item.name, item.ref]));
        const fileOf = (name: string): string => this.locateFile(refs.get(name) ?? "", node.path)?.path ?? name;
        result.localRefs += drawn.localRefs;
        return onlyPicturesOf(result.html, drawn.html, fileOf);
      };
      const preview = previewOf(node.id);
      if (preview) result.preview = preview.split(await draw(preview.text));
      result.tones = await renderTones(texts?.get(node.id), draw);
      result.ownPictures = this.ownPicturesOf(node, result);
      if (this.disposed) return;
      this.rendered.set(node.id, result);
      for (const name of result.attachments) if (!this.ownerPath.has(name)) this.ownerPath.set(name, node.path);
      done++;
    }
    onProgress({ phase: "render", done: total, total });
  }

  /** See RenderedNote.ownPictures. */
  private ownPicturesOf(node: MapNode, note: RenderedNote): string[] {
    const inDetail = assetNamesInHtml(note.html);
    const { cover } = this.sourceParts(node.id);
    if (cover && this.registry.entries().some(item => item.name === inDetail[0] && item.ref === cover))
      inDetail.shift();
    const beside = Object.values(note.tones ?? {}).flatMap(tone => [tone.previewHtml, tone.detailHtml]);
    return [...inDetail, ...[note.preview, ...beside].flatMap(html => assetNamesInHtml(html ?? ""))];
  }

  /**
   * The text each `![[note]]`, `![[note#Heading]]` or `![[note#^block]]` of a note shows, by the target as written. Only
   * Markdown notes of the vault count; the note itself (a cycle), a missing or unreadable note, a missing heading or block, and a vault-internal
   * folder are left out, so the cleaner shows their title only.
   */
  private async readEmbeds(
    detail: string,
    fromPath: string,
    topicId: string,
    firstIndex: number
  ): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    const isInternal = (path: string): boolean => this.isInternalFile(path);
    const drop = this.dropped.get(topicId) ?? new Set<number>();
    const book = isIllustratedBook(this.source);
    const problems: EmbeddedFigure[] = [];
    const leftOutFiles: string[] = [];
    let lost = 0;
    let next = firstIndex;
    const plain = normalizeNewlines(detail);
    const hidden = markdownProtectedRanges(plain);
    for (const match of plain.matchAll(/!\[\[([^\]\n]+)\]\]/g)) {
      const at = match.index ?? 0;
      if (hidden.some(range => at >= range.start && at < range.end)) continue;
      const target = match[1].split(/\\?\|/)[0].trim();
      if (found.has(target)) continue;
      const hash = target.indexOf("#");
      const linkPath = (hash < 0 ? target : target.slice(0, hash)).trim();
      if (!linkPath || classifyShareTarget(linkPath) !== "note") continue;
      const file: TFile | null = this.app.metadataCache.getFirstLinkpathDest(linkPath, fromPath);
      if (!file || file.extension !== "md" || file.path === fromPath) continue;
      if (isInternal(file.path)) continue;
      // A card's own note gives only what the card shows (its detail, never Prompt, Rules or the summary block); any
      // other VAM note in the map's folder (unassigned, archived) shows its title only.
      const mapFolder = this.source.mapPath.split("/").slice(0, -1).join("/");
      // Cards of every tree count, also when the file carries one tree only: another tree's card gives only what a card gives.
      const cards = this.source.whole ?? this.source;
      const card = cards.map.nodes.find(node => node.path === file.path);
      if (!card && mapFolder && file.path.startsWith(`${mapFolder}/`)) continue;
      let text: string;
      try {
        text = card ? shareNoteMarkdown(cards.notes.get(card.id)) : await this.app.vault.cachedRead(file);
      } catch (error) {
        // Deleted or locked meanwhile: its title only, as for a missing note; the rest of the file is still built.
        console.error("VAM: an embedded note could not be read for sharing", error);
        continue;
      }
      if (!card && isManagedShareEmbed(text)) continue;
      let content = extractEmbedContent(withoutPlanRegions(text), hash < 0 ? "" : target.slice(hash + 1));
      if (!content) continue;
      // The embedded note's pictures are checked and dropped like the card's own (numbered after them), then every file
      // reference is anchored to the embedded note's own folder (internal folders and missing files become plain text).
      const figures = figuresOf(content);
      for (const figure of figures)
        if (figure.problem)
          problems.push({
            id: topicId,
            index: next + figure.index,
            alt: figure.alt,
            host: figure.host,
            problem: figure.problem,
            note: file.basename
          });
      const out = new Set(figures.filter(item => drop.has(next + item.index)).map(item => item.index));
      leftOutFiles.push(...this.filesOf(content, out, file.path));
      content = withoutFigures(content, out);
      if (book) content = cleanBookForReader(content);
      content = anchorEmbeddedFiles(content, ref => {
        const found = this.locateFile(ref, file.path);
        if (!found && classifyShareTarget(ref) === "image") lost++;
        return found && !isInternal(found.path) ? found.path : null;
      });
      next += figures.length;
      found.set(target, content);
    }
    this.embeddedFigures.set(topicId, problems);
    this.embeddedLeftOut.set(topicId, leftOutFiles);
    this.lostEmbedded.set(topicId, lost);
    return found;
  }

  private async renderOne(
    detail: string,
    titles: Map<string, string>,
    nodeIds: Map<string, string>,
    embeds: ReadonlyMap<string, string>,
    fromPath: string,
    ticket: BuildTicket
  ): Promise<RenderedNote> {
    const cleaned = cleanShareMarkdown(detail, {
      titleOf: target => titles.get(target),
      nodeIdOf: target => nodeIds.get(target),
      embedOf: target => embeds.get(target),
      attachmentOf: ref => this.registerFile(ref, fromPath),
      embedTitle: title => translate(this.config.language, "share.embed_title_0", title),
      assets: this.registry
    });
    const host = this.host().createDiv();
    const child = new Component();
    this.component.addChild(child);
    // Not anchored to the line start: a fence inside a callout, quote or list item starts with `>` or a list marker.
    const hasDiagram = /(`{3,}|~{3,})[ \t]*mermaid\b/i.test(cleaned.markdown);
    const capture = hasDiagram ? await captureMermaidSources() : { sources: new Map<string, string>(), restore() {} };
    const drawn = hasDiagram ? watchDrawnDiagrams(host) : null;
    try {
      await MarkdownRenderer.render(this.app, cleaned.markdown, host, "", child);
      assertCurrent(ticket);
      await this.settleMermaid(host, ticket);
      const finished = this.finish(
        host,
        (unit, svg) => drawn?.sourceOf(unit) ?? capture.sources.get(svg.getAttribute("id") ?? "") ?? ""
      );
      const used = new Set(assetNamesInHtml(finished.html));
      return {
        html: finished.html,
        diagrams: finished.diagrams,
        diagramsUnsourced: finished.unsourced,
        localRefs: finished.localRefs,
        files: fileNamesInHtml(finished.html),
        // Only images the final HTML shows: a picture used inside a hidden comment must not travel in the file.
        attachments: cleaned.attachments.map(item => item.name).filter(name => used.has(name)),
        ownPictures: [],
        mermaidUndrawn: finished.undrawn,
        mermaidBlocked: finished.blocked
      };
    } finally {
      drawn?.stop();
      capture.restore();
      this.component.removeChild(child);
      host.remove();
    }
  }

  /**
   * Draws a (translated) diagram source in the hidden host the same way a note's diagrams are drawn and returns the
   * SVG, or null when it did not draw (blocked, timed out, error). The service scrubs it before it is used.
   */
  async renderDiagram(source: string, signal: AbortSignal): Promise<Element | null> {
    if (this.disposed || signal.aborted) return null;
    const ticket: BuildTicket = { generation: 0, signal, isCurrent: () => !signal.aborted && !this.disposed };
    const host = this.host().createDiv();
    const child = new Component();
    this.component.addChild(child);
    try {
      const fence = source.includes("```") ? "~~~~" : "```";
      await MarkdownRenderer.render(this.app, `${fence}mermaid\n${source}\n${fence}`, host, "", child);
      await this.settleMermaid(host, ticket);
      const unit = topLevelMermaid(host)[0];
      const svg = unit ? drawnSvg(unit) : null;
      return svg ? (svg.cloneNode(true) as Element) : null;
    } catch {
      return null;
    } finally {
      this.component.removeChild(child);
      host.remove();
    }
  }

  /** Waits until every diagram has drawn, or the per-note timeout passes. A vault that has not allowed Mermaid never draws; do not wait for it. */
  private async settleMermaid(host: HTMLElement, ticket: BuildTicket): Promise<void> {
    const deadline = Date.now() + (this.config.mermaidTimeoutMs ?? 10_000);
    for (;;) {
      const pending =
        undrawnCodeBlocks(host) + topLevelMermaid(host).filter(unit => !isBlocked(unit) && !drawnSvg(unit)).length;
      if (!pending || Date.now() >= deadline) return;
      await pause(ticket, 100);
    }
  }

  /** Mermaid out, sanitize, scrub, mermaid back in. See share-dom.ts for why the diagrams take this detour. */
  private finish(
    host: HTMLElement,
    sourceOf: (unit: Element, svg: Element) => string
  ): {
    html: string;
    undrawn: number;
    blocked: number;
    localRefs: number;
    diagrams: ShareTranslateDiagram[];
    unsourced: number;
  } {
    // What Obsidian hides (work records with vault paths among them) is not shared: it goes before anything looks at the note.
    dropHiddenContent(host);
    // The privacy decision about note links: count on the renderer's own output, before anything is rewritten.
    const localRefs = countLocalReferences(host);
    const diagrams: Element[] = [];
    const diagramSources: string[] = [];
    let undrawn = 0;
    let blocked = 0;
    const note = (key: "share.mermaid_blocked_note" | "share.mermaid_undrawn_note"): string =>
      translate(this.config.language, key);
    topLevelMermaid(host).forEach(unit => {
      const svg = drawnSvg(unit);
      if (svg) {
        const copy = svg.cloneNode(true) as SVGSVGElement;
        if (scrubMermaidSvg(copy)) {
          diagrams.push(copy);
          diagramSources.push(sourceOf(unit, copy));
          const slot = createDiv();
          slot.className = "vam-mermaid-slot";
          unit.replaceWith(slot);
          return;
        }
      }
      // The source comes from this diagram's own DOM, never from the Markdown (hidden fences would misalign).
      const code = domDiagramSource(unit);
      const wasBlocked = isBlocked(unit);
      if (wasBlocked) blocked++;
      else undrawn++;
      const fallback = createDiv();
      if (code) {
        const pre = createEl("pre");
        const codeEl = createEl("code");
        codeEl.className = "language-mermaid";
        codeEl.textContent = code;
        pre.append(codeEl);
        fallback.append(pre);
      }
      const caption = createEl("p");
      caption.className = "vam-mermaid-note";
      caption.textContent = note(wasBlocked ? "share.mermaid_blocked_note" : "share.mermaid_undrawn_note");
      fallback.append(caption);
      unit.replaceWith(fallback);
    });
    // A code block still waiting for the renderer when time ran out.
    for (const pre of Array.from(host.querySelectorAll("pre")))
      if (
        pre.querySelector("code.language-mermaid") &&
        !pre.nextElementSibling?.classList.contains("vam-mermaid-note")
      ) {
        undrawn++;
        const caption = createEl("p");
        caption.className = "vam-mermaid-note";
        caption.textContent = note("share.mermaid_undrawn_note");
        pre.after(caption);
      }
    // Video, audio and frames are never carried: each becomes a link card (or visible text) before the sanitizer sees it.
    replaceMediaWithLinks(
      host,
      {
        label: (kind, name) =>
          translate(
            this.config.language,
            kind === "video" ? "share.media_video_0" : kind === "audio" ? "share.media_audio_0" : "share.media_embed_0",
            name
          ).replace(/[:：]\s*$/, "")
      },
      tag => createEl(tag)
    );
    // Formulas: the LaTeX is read now (the sanitizer would flatten MathJax's markup to bare characters) and MathML is made later.
    const formulas = collectFormulas(host);
    const clean = createDiv();
    clean.append(sanitizeHTMLToDom(host.innerHTML));
    unwrapLocalLinks(clean, () => createSpan());
    scrubShareTree(clean);
    applyNodeLinks(
      clean,
      new Set(this.source.map.nodes.filter(node => this.source.notes.has(node.id)).map(node => node.id)),
      () => createEl("a"),
      new Set(this.files.keys())
    );
    this.fillFormulas(clean, formulas);
    const slots = Array.from(clean.querySelectorAll(".vam-mermaid-slot"));
    slots.forEach((slot, index) => {
      const diagram = diagrams[index];
      if (diagram) slot.replaceWith(diagram);
      else slot.remove();
    });
    // A diagram's place is its order among the top-level svg elements of the final html (a note's own svg counts too).
    const finalSvgs = topLevelSvgs(clean);
    const placed = placeDiagrams(finalSvgs, diagrams, diagramSources);
    const unsourced = diagrams.filter((diagram, index) => !diagramSources[index] && finalSvgs.includes(diagram)).length;
    return { html: clean.innerHTML, undrawn, blocked, localRefs, diagrams: placed, unsourced };
  }

  /** Each formula slot becomes MathML from MathJax, rebuilt from a whitelist; without usable MathML it becomes the LaTeX source and a note. */
  private fillFormulas(clean: HTMLElement, formulas: readonly Formula[]): void {
    const mathJax = (
      activeWindow as unknown as { MathJax?: { tex2mml?: (latex: string, options: { display: boolean }) => string } }
    ).MathJax;
    const tex2mml = mathJax?.tex2mml
      ? (latex: string, options: { display: boolean }) => mathJax.tex2mml!(latex, options)
      : undefined;
    const deps = {
      tex2mml,
      parse: (mml: string) => new DOMParser().parseFromString(mml, "text/html").querySelector("math"),
      create: (name: string) => activeDocument.createElementNS(MATHML_NS, name)
    };
    Array.from(clean.querySelectorAll(`.${FORMULA_SLOT}`)).forEach((slot, index) => {
      const formula = formulas[index];
      if (!formula) {
        slot.remove();
        return;
      }
      const math = mathFromLatex(formula.latex, formula.display, deps);
      if (math) {
        slot.replaceWith(math);
        return;
      }
      const wrap = formula.display ? createDiv() : createSpan();
      const code = createEl("code");
      code.className = MATH_SOURCE_CLASS;
      code.textContent = formula.latex;
      const note = createSpan();
      note.className = MATH_NOTE_CLASS;
      note.textContent = ` ${translate(this.config.language, "share.math_source_note")}`;
      wrap.append(code, note);
      slot.replaceWith(wrap);
    });
  }

  /**
   * True for a file in one of VAM's own folders, except the folder of the map being shared: that map's notes and
   * attachments are its content. Its chat records (map and topic chats) and every other VAM folder stay out.
   */
  private isInternalFile(path: string): boolean {
    const mapFolder = this.source.mapPath.split("/").slice(0, -1).join("/");
    if (mapFolder && path.startsWith(`${mapFolder}/`)) return path.startsWith(`${mapFolder}/${MAP_CHATS_FOLDER}/`);
    return (this.config.internalFolders ?? []).some(folder => path === folder || path.startsWith(`${folder}/`));
  }

  /** The card name for a non-picture file a note embeds; a file that cannot be found or lives in a vault-internal folder still gets a card (it says the file is not included). */
  private registerFile(ref: string, fromPath: string): string {
    let found: TFile | null = this.app.metadataCache.getFirstLinkpathDest(ref, fromPath);
    if (found && this.isInternalFile(found.path)) found = null;
    // A note is never shipped as raw bytes, whatever syntax pointed at it.
    if (found && found.extension.toLowerCase() === "md") found = null;
    const key = found ? found.path : `?${ref}`;
    const existing = this.fileNames.get(key);
    if (existing) return existing;
    const name = `file-${this.fileNames.size + 1}`;
    this.fileNames.set(key, name);
    this.files.set(name, {
      path: found?.path ?? null,
      file: (found?.name ?? ref.split(/[\\/]/).pop() ?? ref).trim(),
      size: found?.stat.size ?? 0
    });
    return name;
  }

  /** Reads the bytes of the files the notes show, once each; a file over the size limit or unreadable stays null. */
  private async readFiles(ticket: BuildTicket): Promise<void> {
    const names = new Set([...this.rendered.values()].flatMap(note => note.files));
    for (const name of names) {
      if (this.fileData.has(name)) continue;
      const entry = this.files.get(name);
      const file = entry?.path ? this.app.vault.getFileByPath(entry.path) : null;
      let data: string | null = null;
      if (file && entry && entry.size > 0 && entry.size <= SHARE_ATTACHMENT_MAX_BYTES) {
        try {
          const bytes = await this.app.vault.readBinary(file);
          // The registered stat is a snapshot: the file may have changed before or during the read.
          if (bytes.byteLength === entry.size && bytes.byteLength <= SHARE_ATTACHMENT_MAX_BYTES)
            data = SHARE_ATTACHMENT_DATA_PREFIX + bytesToBase64(bytes);
        } catch {
          data = null;
        }
      }
      assertCurrent(ticket);
      if (this.disposed) return;
      this.fileData.set(name, data);
    }
  }

  /** The vault file a registered image name points at, or null when it cannot be found or is not a known image type. */
  private resolveImageFile(
    name: string,
    ref = this.registry.entries().find(item => item.name === name)?.ref
  ): { path: string; mime: string } | null {
    const fromPath = this.ownerPath.get(name);
    if (ref === undefined || fromPath === undefined) return null;
    const ext = ref.split("#")[0].split(".").pop()?.toLowerCase() ?? "";
    const mime = IMAGE_MIME[ext];
    if (!mime) return null;
    const folder = fromPath.split("/").slice(0, -1).join("/");
    const relative = resolveRelative(folder, ref);
    const candidates = [
      this.app.metadataCache.getFirstLinkpathDest(ref, fromPath)?.path,
      relative ? normalizePath(relative) : undefined,
      normalizePath(ref)
    ];
    for (const path of candidates) {
      const file = path ? this.app.vault.getFileByPath(path) : null;
      if (file) return { path: file.path, mime };
    }
    return null;
  }

  private resolveImage(name: string, ref?: string): { bytes: Promise<ArrayBuffer>; mime: string } | null {
    const found = this.resolveImageFile(name, ref);
    const file = found ? this.app.vault.getFileByPath(found.path) : null;
    return found && file ? { bytes: this.app.vault.readBinary(file), mime: found.mime } : null;
  }

  /**
   * The asset name for a picture at a vault path (a cover, an annotated image): the name a note already registered for
   * the same vault file when there is one, so the picture is encoded and embedded once; otherwise a new name owned by `owner`.
   * `nameOfFile` (vault path to name) holds the names registered so far and gets the new one.
   */
  private assetNameFor(path: string, owner: string, nameOfFile: Map<string, string>): string {
    const target = normalizePath(path);
    const known = nameOfFile.get(target);
    if (known) return known;
    const name = this.registry.nameFor(target);
    if (!this.ownerPath.has(name)) this.ownerPath.set(name, owner);
    const file = this.resolveImageFile(name, target)?.path;
    if (file && !nameOfFile.has(file)) nameOfFile.set(file, name);
    return name;
  }

  /** Names the cover pictures and annotated images (once), after the notes have registered theirs. */
  private nameExtraImages(): void {
    this.coverNames.clear();
    this.imageNames.clear();
    this.previewNames.clear();
    this.smallImages.clear();
    this.coverImages.clear();
    const nameOfFile = new Map<string, string>();
    const fileOfName = new Map<string, string>();
    for (const { name, ref } of this.registry.entries()) {
      const file = this.resolveImageFile(name, ref)?.path;
      if (file && !nameOfFile.has(file)) nameOfFile.set(file, name);
      if (file) fileOfName.set(name, file);
    }
    for (const node of this.source.map.nodes) {
      const cover = this.coverOf(node);
      if (cover) this.coverNames.set(node.id, this.assetNameFor(cover, node.path, nameOfFile));
    }
    for (const item of this.source.map.canvasItems ?? []) {
      const raw = item as unknown as Record<string, unknown>;
      if (
        (raw.kind === "annotated-image" || raw.kind === "image") &&
        typeof raw.id === "string" &&
        typeof raw.path === "string" &&
        raw.path
      )
        this.imageNames.set(raw.id, this.assetNameFor(raw.path, this.source.mapPath, nameOfFile));
    }
    this.nameCoverImages(nameOfFile, fileOfName);
    const large = new Set(nameOfFile.values());
    const nodes = this.source.map.nodes;
    // A picture left out of a note is not brought back by a preview, whatever card it stands on.
    const out = new Set(nodes.flatMap(node => this.leftOutFiles(node)));
    for (const node of nodes) {
      const cover = this.source.previewCovers?.get(node.id);
      if (!cover || out.has(cover.path)) continue;
      const name = this.assetNameFor(cover.path, node.path, nameOfFile);
      this.previewNames.set(node.id, name);
      if (!large.has(name)) this.smallImages.add(name);
    }
  }

  /**
   * The pictures that are a cover and nothing else. Anything a reader may look at closely keeps its size: a picture in a card's
   * text, on the map, in a book, or cropped (a crop shows a part of it at the card's full width).
   */
  private nameCoverImages(nameOfFile: ReadonlyMap<string, string>, fileOfName: Map<string, string>): void {
    if (sharedAsBook(this.source)) return;
    for (const [file, name] of nameOfFile) fileOfName.set(name, file);
    const fileOf = (name: string): string => fileOfName.get(name) ?? name;
    const keep = new Set([...this.imageNames.values()].map(fileOf));
    for (const note of this.rendered.values()) for (const name of note.ownPictures) keep.add(fileOf(name));
    for (const [id, name] of this.coverNames) if (this.source.coverLooks?.get(id)?.frame) keep.add(fileOf(name));
    const covers = new Set([...this.coverNames.values()].map(fileOf).filter(file => !keep.has(file)));
    for (const [name, file] of fileOfName) if (covers.has(file)) this.coverImages.add(name);
  }
  private sizeOf(name: string): ImageSize {
    return this.coverImages.has(name) ? "cover" : this.smallImages.has(name) ? "preview" : "full";
  }

  /** Asset name -> vault path of the pictures a dark page shows in place of the figures' own (core/live-figure-files.ts), as the note does. */
  private darkPictures(names: Iterable<string>): Map<string, string> {
    const found = new Map<string, string>();
    for (const name of names) {
      const dark = figureBeside(this.app.vault, this.resolveImageFile(name)?.path ?? "")?.dark;
      if (!dark) continue;
      found.set(name + DARK_ASSET, dark.path);
      this.ownerPath.set(name + DARK_ASSET, this.ownerPath.get(name)!);
    }
    return found;
  }

  /** Converts every vault image the rendered notes use, once. */
  async ensureImages(ticket: BuildTicket, onProgress: (progress: ShareProgress) => void): Promise<void> {
    this.nameExtraImages();
    const inNotes = new Set([...this.rendered.values()].flatMap(note => note.attachments));
    const darkRefs = this.darkPictures(inNotes);
    const names = [
      ...new Set([
        ...inNotes,
        ...darkRefs.keys(),
        ...this.coverNames.values(),
        ...this.imageNames.values(),
        ...this.previewNames.values()
      ])
    ];
    this.shownImages = new Set(names);
    const todo = names.filter(name => !this.images.has(name) || this.imageSizes.get(name) !== this.sizeOf(name));
    const web = this.config.fetchWebImage
      ? [...new Set([...this.rendered.values()].flatMap(note => webImageSources(note.html)))]
      : [];
    const webTodo = web.filter(src => !this.webImages.has(src));
    const total = names.length + web.length;
    let done = total - todo.length - webTodo.length;
    const refs = new Map([...this.registry.entries().map(item => [item.name, item.ref] as const), ...darkRefs]);
    const converted: (string | null)[] = [];
    let next = 0;
    let stored = 0;
    const worker = async (): Promise<void> => {
      while (next < todo.length) {
        const index = next++;
        assertCurrent(ticket);
        onProgress({ phase: "images", done, total });
        let data: string | null = null;
        try {
          const found = this.resolveImage(todo[index], refs.get(todo[index]));
          if (found)
            data = await encodeShareImage(await found.bytes, found.mime, ...IMAGE_SIZES[this.sizeOf(todo[index])]);
        } catch {
          data = null;
        }
        assertCurrent(ticket);
        if (this.disposed) return;
        converted[index] = data;
        // Stored in the order of `names`, whichever picture is ready first: it is the order the file carries them in.
        for (; converted[stored] !== undefined; stored++) {
          this.images.set(todo[stored], converted[stored]);
          this.imageSizes.set(todo[stored], this.sizeOf(todo[stored]));
        }
        done++;
      }
    };
    await Promise.all(Array.from({ length: Math.min(IMAGES_AT_ONCE, todo.length) }, worker));
    if (this.disposed) return;
    let nextWeb = 0;
    const webWorker = async (): Promise<void> => {
      while (nextWeb < webTodo.length) {
        const src = webTodo[nextWeb++];
        assertCurrent(ticket);
        onProgress({ phase: "images", done, total });
        const data = await this.downloadWebImage(webImageAddress(src), ticket);
        assertCurrent(ticket);
        if (this.disposed) return;
        // Names follow the order the downloads finish in; they are only keys inside the file. A failed or slow download is not
        // remembered, so the next build of this dialog tries it again.
        if (data !== RETRY_WEB_IMAGE)
          this.webImages.set(src, data ? { name: `${WEB_ASSET_PREFIX}${this.webImages.size + 1}`, data } : null);
        done++;
      }
    };
    await Promise.all(Array.from({ length: Math.min(IMAGES_AT_ONCE, webTodo.length) }, webWorker));
    if (this.disposed) return;
    onProgress({ phase: "images", done: total, total });
    await this.readFiles(ticket);
  }

  /**
   * One web picture as a data URL; null when it stays a web link for good (not a PNG, JPEG, GIF or WebP picture by its own bytes, never
   * the Content-Type; too big; an address the transport refuses; undecodable); RETRY_WEB_IMAGE when it stays a link this time only (the
   * download failed or took too long, or the file already carries WEB_IMAGES_MAX_TOTAL_BYTES). The timeout and a cancelled build abort
   * the download itself; a cancelled build throws StaleBuildError.
   */
  private async downloadWebImage(url: string, ticket: BuildTicket): Promise<string | null | typeof RETRY_WEB_IMAGE> {
    const fetch = this.config.fetchWebImage;
    if (!fetch || this.webBytes >= WEB_IMAGES_MAX_TOTAL_BYTES) return RETRY_WEB_IMAGE;
    const download = new AbortController();
    let timer: number | undefined;
    let onAbort: (() => void) | undefined;
    // The fetch stops on the signal; the race also stops waiting for one that does not.
    const stopped = new Promise<typeof RETRY_WEB_IMAGE>((resolve, reject) => {
      timer = window.setTimeout(() => {
        download.abort();
        resolve(RETRY_WEB_IMAGE);
      }, this.config.webImageTimeoutMs ?? WEB_IMAGE_TIMEOUT_MS);
      onAbort = () => {
        download.abort();
        reject(new StaleBuildError());
      };
      if (ticket.signal.aborted) onAbort();
      else ticket.signal.addEventListener("abort", onAbort, { once: true });
    });
    let answer: Awaited<ReturnType<PictureFetch>> | null | typeof RETRY_WEB_IMAGE;
    try {
      answer = await Promise.race([
        // A refused address or a picture over the cap (PictureFetchError "url" / "size") is final; anything else is tried again.
        fetch(url, { signal: download.signal, maxBytes: WEB_IMAGE_MAX_BYTES }).catch((error: unknown) => {
          const reason = (error as { reason?: unknown } | null)?.reason;
          return reason === "url" || reason === "size" ? null : RETRY_WEB_IMAGE;
        }),
        stopped
      ]);
    } finally {
      window.clearTimeout(timer);
      if (onAbort) ticket.signal.removeEventListener("abort", onAbort);
    }
    if (!answer || answer === RETRY_WEB_IMAGE) return answer;
    if (answer.status < 200 || answer.status > 299) return RETRY_WEB_IMAGE;
    const bytes = answer.bytes;
    if (bytes.byteLength === 0 || bytes.byteLength > WEB_IMAGE_MAX_BYTES) return null;
    const mime = sniffRasterMime(bytes);
    if (!mime) return null;
    if (this.webBytes + bytes.byteLength > WEB_IMAGES_MAX_TOTAL_BYTES) return RETRY_WEB_IMAGE;
    this.webBytes += bytes.byteLength;
    return this.encodeWebImage(bytes, mime);
  }

  /** Re-encodes a downloaded picture like a vault picture (decoded to pixels and drawn again: nothing else in the bytes travels). */
  private encodeWebImage(bytes: ArrayBuffer, mime: string): Promise<string | null> {
    return encodeShareImage(bytes, mime);
  }

  /** `src` value -> asset name of the web pictures the file carries (empty without images). */
  private webAssetNames(includeImages: boolean): Map<string, string> {
    const names = new Map<string, string>();
    if (includeImages) for (const [src, entry] of this.webImages) if (entry) names.set(src, entry.name);
    return names;
  }

  forbiddenStrings(): ForbiddenString[] {
    if (!this.forbidden) {
      const adapter = this.app.vault.adapter;
      const folder = this.source.mapPath.split("/").slice(0, -1).join("/");
      this.forbidden = forbiddenStringsFor(
        {
          vaultPath: adapter instanceof FileSystemAdapter ? adapter.getBasePath() : undefined,
          vaultName: this.app.vault.getName(),
          mapFolder: folder,
          externalPaths: externalForbiddenPaths(loadExternalSources(this.app, this.source.map.id)),
          internalFolders: this.config.internalFolders
        },
        // Every tree's note paths and models, also when the file carries one tree only.
        (this.source.whole ?? this.source).map,
        [...(this.source.whole ?? this.source).notes.values()]
      );
    }
    return this.forbidden;
  }

  /**
   * What the translation service translates: exactly the text the original payload carries (so a field the payload
   * leaves out is never translated), plus the source of each drawn diagram. Needs the notes rendered and the images read.
   */
  translationSource(options: ShareOptionsInput, sourceLanguage: ShareOriginalLanguage): ShareTranslateSource {
    const { payload } = this.buildPayload(options);
    const texts = options.layout === "ebook" && sharedAsBook(this.source) ? [] : mapTextsOf(payload);
    return {
      mapId: this.source.map.id,
      title: payload.title,
      ...(texts.length ? { texts } : {}),
      sourceLanguage,
      nodes: payload.nodes.map(node => ({
        id: node.id,
        title: node.title,
        summary: node.summary,
        ...(node.detailHtml ? { detailHtml: node.detailHtml } : {}),
        ...(node.detailHtml && this.rendered.get(node.id)?.diagrams.length
          ? { diagrams: this.rendered.get(node.id)?.diagrams }
          : {}),
        ...(node.detailHtml && this.rendered.get(node.id)?.diagramsUnsourced
          ? { diagramsUnsourced: this.rendered.get(node.id)?.diagramsUnsourced }
          : {})
      }))
    };
  }

  private bookTitle(): string {
    return illustratedBookTitle(this.source);
  }

  /** The pictures the cards name that the vault no longer has and that never got an asset name; `left` holds the cards the file leaves out. */
  private lostPictures(left?: { has(id: string): boolean }): number {
    const lostOf = (id: string): number => (this.source.lostPictures?.get(id) ?? 0) + (this.lostEmbedded.get(id) ?? 0);
    return this.source.map.nodes.reduce((sum, { id }) => (left?.has(id) ? sum : sum + lostOf(id)), 0);
  }

  private buildPayload(options: ShareOptionsInput): {
    payload: SharePayload;
    failed: Set<string>;
    notesWithContent: number;
    undrawn: number;
    blocked: number;
  } {
    const language = this.config.language;
    const omitted = translate(language, "share.viewer_image_omitted");
    // A picture read for an earlier version of the file and left out since stays behind.
    const images = [...this.images].filter(([name]) => this.shownImages?.has(name) ?? true);
    // Without its dark picture a figure still shows its own.
    const failed = new Set(
      images.filter(([name, data]) => data === null && !name.endsWith(DARK_ASSET)).map(([name]) => name)
    );
    const notesById: Record<string, ShareNoteInput> = {};
    let notesWithContent = 0;
    const webNames = this.webAssetNames(options.includeImages);
    let undrawn = 0;
    let blocked = 0;
    for (const node of this.source.map.nodes) {
      const note = this.source.notes.get(node.id);
      if (!note) continue;
      const entry: ShareNoteInput = {
        title: plainWikilinks(note.title),
        summary: plainWikilinks(shownSummary(note)),
        status: note.status,
        ...cardLook(note, this.source.unsourced?.get(node.id), outOfBook(this.source, node.id)),
        ...(note.links?.length ? { links: note.links } : {})
      };
      const rendered = this.rendered.get(node.id);
      if (shareNoteMarkdown(note).trim()) notesWithContent++;
      if (rendered && options.includeDetail) {
        undrawn += rendered.mermaidUndrawn;
        blocked += rendered.mermaidBlocked;
      }
      const dropNames = options.includeImages ? failed : null;
      const carried = (html: string): string => embedWebImages(omitAssetImages(html, dropNames, omitted), webNames);
      if (options.includeDetail && rendered) {
        entry.detailHtml = carried(rendered.html);
        entry.previewHtml = carried(rendered.preview ?? "");
      }
      entry.tones = carriedTones(this.source.tones?.texts.get(node.id), rendered?.tones, plainWikilinks, carried);
      notesById[node.id] = entry;
    }
    const assets: Record<string, string> = {};
    if (options.includeDetail && options.includeImages)
      for (const [name, data] of images) if (data) assets[name] = data;
    // A downloaded web picture travels only when a note of this file shows it.
    if (options.includeDetail && options.includeImages) {
      const shown = new Set(Object.values(notesById).flatMap(note => note.detailHtml || []));
      for (const entry of this.webImages.values())
        if (entry && [...shown].some(html => html.includes(`src="vam-asset:${entry.name}"`)))
          assets[entry.name] = entry.data;
    }
    // The files the shown notes carry as cards; their bytes travel only with notes and images on, and only when they were read (size limit).
    const fileNames = options.includeDetail
      ? [...new Set(payloadNodeIds(this.source.map.nodes).flatMap(id => this.rendered.get(id)?.files ?? []))]
      : [];
    const attachments = fileNames.flatMap(name => {
      const entry = this.files.get(name);
      return entry ? [{ name, file: entry.file, size: entry.size }] : [];
    });
    if (options.includeDetail && options.includeImages)
      for (const { name } of attachments) {
        const data = this.fileData.get(name);
        if (data) assets[name] = data;
      }
    const base = buildSharePayload(this.source.map, notesById, {
      includeDetail: options.includeDetail,
      includeImages: options.includeImages && options.includeDetail,
      language,
      vamVersion: this.config.vamVersion,
      exportedAt: (this.config.now?.() ?? new Date()).toISOString(),
      assets,
      attachments,
      covers: Object.fromEntries(
        [...this.coverNames].map(([id, asset]) => [id, { asset, ...this.source.coverLooks?.get(id) }])
      ),
      previewCovers: previewCovers(this.previewNames, this.source.previewCovers),
      previewScale: this.source.previewScale,
      tones: shareTones(this.source.map, this.source.tones, plainWikilinks),
      imageAssets: Object.fromEntries(this.imageNames),
      ...(this.source.ringHeights?.size ? { ringHeights: Object.fromEntries(this.source.ringHeights) } : {}),
      ...(this.source.refTitles?.size ? { refTitles: Object.fromEntries(this.source.refTitles) } : {}),
      ...(this.source.canvas ? { canvas: this.source.canvas } : {}),
      treeAreas: hasTreeAreas(this.source.whole?.map ?? this.source.map),
      plainText: plainWikilinks,
      ...(sharedAsBook(this.source) ? { bookTitle: this.bookTitle() } : {}),
      ...(sharedAsBook(this.source) && (options.layout || options.bookOpen)
        ? { bookOpen: options.layout ? (options.layout === "map" ? "map" : "read") : options.bookOpen }
        : {})
    });
    const payload = withLevels(base, this.source, options.includeDetail);
    return { payload, failed, notesWithContent, undrawn, blocked };
  }

  /** The book for its owner to read inside VAM. No leak gate: nothing leaves the vault, and `assemble` makes no file from such an exporter. */
  ownReading(): EbookPayload {
    if (!this.config.ownReading) throw new Error("Not an exporter for the owner's own reading.");
    const { payload } = this.buildPayload({ includeDetail: true, includeImages: true, layout: "ebook" });
    return this.asEbook(payload);
  }
  private asEbook(payload: SharePayload): EbookPayload {
    const { map, notes, ownCovers } = this.source;
    const book = toEbookPayload(payload, bookLeftOutIds(map), bookKindOfSource(this.source).kind, ownCovers);
    return withoutMapPoints(book, notes);
  }

  /**
   * Builds the payload and file text from what is cached, and runs both leak scans on the whole payload, the translated
   * languages included (fail closed). Writes nothing.
   */
  assemble(options: ShareOptionsInput, translation?: AttachTranslationsOptions): ShareBuildResult {
    if (this.config.ownReading) throw new Error("An exporter for the owner's own reading never makes a file.");
    const language = this.config.language;
    const base = this.buildPayload(options);
    const { failed, notesWithContent, undrawn, blocked } = base;
    // Compact translations are rebuilt from this payload's own notes, and the gates scan what the viewer will show (D-2026-10-122).
    const rebuiltTranslations = translation
      ? translatePayload(base.payload, translation, language, this.config.rebuildDom ?? platformRebuildDom)
      : null;
    const payload = rebuiltTranslations?.payload ?? base.payload;
    const ui = shareViewerUiFor(language);
    const forbidden = this.forbiddenStrings();
    // The shell text covers the interface text of every language the file carries.
    const shellKey = `${language}|${(payload.languages ?? []).join(",")}`;
    if (!this.shellText || this.shellText.key !== shellKey)
      this.shellText = { key: shellKey, text: renderShareShell(ui, payload.languages) };
    const hits = [...scanPayloadForLeaks(payload, forbidden), ...scanForLeaks(this.shellText.text, forbidden)];
    // The ebook layout scans what the book file carries as well: its shell and its whole JSON (the projection holds less than `payload`, so nothing the base scan blocks gets through).
    const ebook =
      options.layout === "ebook" && sharedAsBook(this.source)
        ? {
            ui: ebookViewerUiFor(language),
            payload: this.asEbook(payload)
          }
        : null;
    if (ebook) {
      const ebookKey = `${language}|${(payload.languages ?? []).join(",")}`;
      if (!this.ebookShellText || this.ebookShellText.key !== ebookKey)
        this.ebookShellText = { key: ebookKey, text: renderEbookShell(ebook.ui, payload.languages) };
      hits.push(
        ...scanForLeaks(this.ebookShellText.text, forbidden),
        ...scanForLeaks(serializeEbookJson(ebook.payload), forbidden)
      );
    }
    const renderedLeaks = renderedLeakCategories(this.rendered.values(), options);
    const rebuiltLeaks: LeakCategory[] = [];
    if (rebuiltTranslations) {
      for (const { language: id, piece } of rebuiltTranslations.pieces)
        rebuiltLeaks.push(...leakCategoriesInTranslation(id, piece, forbidden, rebuiltTranslations.rebuilt[id]));
      if (rebuiltTranslations.localRefs > 0) rebuiltLeaks.push("wikilink");
    }
    const found = [...new Set<LeakCategory>([...hits.map(hit => hit.category), ...renderedLeaks, ...rebuiltLeaks])];
    const onlyModelNames = found.length > 0 && found.every(category => category === "model-name");
    const modelNames = onlyModelNames ? modelNamePlaces(payload, forbidden) : undefined;
    const leakCategories = onlyModelNames && options.allowModelNames ? [] : found;
    const leakTopics = leakCategories.length
      ? payload.nodes
          .filter(node => scanPayloadForLeaks({ nodes: [node] } as unknown as SharePayload, forbidden).length)
          .map(node => ({ title: node.title, excerpt: leakExcerpt(node, forbidden) }))
      : [];
    // The book counts only its own cards' notes.
    const droppedNotes = ebook
      ? (() => {
          const left = bookLeftOutIds(this.source.map);
          return this.source.map.nodes.filter(node => {
            const note = left.has(node.id) ? this.source.notes.get(node.id) : undefined;
            return note !== undefined && Boolean(shareNoteMarkdown(note).trim());
          }).length;
        })()
      : 0;
    // The book counts only the unreadable pictures of its own cards (a left-out card's picture is not in the file).
    const bookFailed = ebook
      ? (() => {
          const left = bookLeftOutIds(this.source.map);
          const names = new Set<string>();
          for (const node of this.source.map.nodes) {
            if (left.has(node.id)) continue;
            for (const m of this.rendered.get(node.id)?.html.matchAll(/vam-asset:([^"]*)"/g) ?? []) names.add(m[1]);
            const cover = this.coverNames.get(node.id);
            if (cover) names.add(cover);
          }
          return [...failed].filter(name => names.has(name)).length + this.lostPictures(left);
        })()
      : failed.size + this.lostPictures();
    const scoped = scopeCountsToMode(options, {
      notesWithContent: notesWithContent - droppedNotes,
      failedImages: bookFailed
    });
    // The dialog counts what the file carries: the ebook payload when the ebook branch runs.
    const carried = ebook ? ebook.payload : payload;
    const counts = {
      topics: carried.nodes.length,
      notesWithContent: scoped.notesWithContent,
      images: Object.entries(carried.assets).filter(
        ([name, data]) => data.startsWith("data:image/") && !name.endsWith(DARK_ASSET)
      ).length,
      ...webImageCount(carried.nodes)
    };
    const shared = {
      payload,
      counts,
      leakCategories,
      leakTopics,
      ...(modelNames ? { modelNames } : {}),
      failedImages: scoped.failedImages,
      mermaidUndrawn: undrawn,
      mermaidBlocked: blocked,
      ...(ebook && bookKindOfSource(this.source).unreadable ? { bookKindUnreadable: true as const } : {})
    };
    if (leakCategories.length) return { ...shared, bytes: 0 };
    const html = ebook ? renderEbookHtml(ebook.payload, ebook.ui) : renderShareHtml(payload, ui);
    return { ...shared, html, bytes: new TextEncoder().encode(html).length };
  }
}
