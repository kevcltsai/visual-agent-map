import type {
  ShareAttachmentPayload,
  ShareMapTranslation,
  ShareNodePayload,
  ShareNodeTranslation,
  SharePayload
} from "./share-format";
import { isStoredBookKind, type StoredBookKind } from "../../core/book-pipeline/book-kind";
import { bookParentOf } from "../../core/book-pipeline/structure-edit";
import { ATTACHMENT_HREF_PREFIX } from "./share-node-links";
import { summaryLead } from "../../core/deep-summary";
import { pointsFromText } from "../../core/points-from";
import type { Note } from "../../repository";
import { DARK_ASSET } from "./viewer/image-data";

/** The `vam-ebook` v1 file format: the reading projection of a share payload, with no map geometry at all. */
export const EBOOK_FORMAT = "vam-ebook";
export const EBOOK_VERSION = 1;

/** One card of the book. Reading order is the array order (parent first, children in order). */
export interface EbookNode {
  id: string;
  parentId: string | null;
  title: string;
  summary: string;
  detailHtml?: string;
  /** `own`: the owner chose it (else the book found it by itself). */
  cover?: { asset: string; own?: true };
  translations?: Record<string, ShareNodeTranslation>;
  links?: string[];
}

export interface EbookPayload {
  format: typeof EBOOK_FORMAT;
  version: typeof EBOOK_VERSION;
  title: string;
  exportedAt: string;
  source: { vamVersion: string; mapId: string };
  contentLanguage?: string;
  languages?: string[];
  /** The book's kind when it is a 圖解書 or a 圖集. Absent for an illustrated book (and for every file made before the kind existed). */
  bookKind?: StoredBookKind;
  translations?: Record<string, ShareMapTranslation>;
  nodes: EbookNode[];
  assets: Record<string, string>;
  attachments?: ShareAttachmentPayload[];
}

const ASSET_REF = /\ssrc="vam-asset:([^"]*)"/g;
const FILE_REF = new RegExp(`\\shref="${ATTACHMENT_HREF_PREFIX}([^"]*)"`, "g");

/** Depth-first pre-order, children in array order (the viewer's `childIndex` order). Cards whose parent is missing come last, in array order. */
function readingOrder(nodes: readonly ShareNodePayload[]): ShareNodePayload[] {
  const ids = new Set(nodes.map(node => node.id));
  const children = new Map<string | null, ShareNodePayload[]>();
  for (const node of nodes) {
    const key = node.parentId !== null && ids.has(node.parentId) ? node.parentId : null;
    const list = children.get(key);
    if (list) list.push(node);
    else children.set(key, [node]);
  }
  const out: ShareNodePayload[] = [];
  const seen = new Set<string>();
  const visit = (node: ShareNodePayload): void => {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    out.push(node);
    for (const child of children.get(node.id) ?? []) visit(child);
  };
  for (const root of children.get(null) ?? []) visit(root);
  for (const node of nodes) visit(node);
  return out;
}

/**
 * Projects a share payload to the book: reading order, text and pictures only, and only the assets the book uses.
 * `dropped` = cards that are on the map but not in the book (left out or merged): they and their pictures and files do not
 * travel, and a kept card under one reads under its nearest kept ancestor, at the place the dropped card had.
 */
export function toEbookPayload(
  payload: SharePayload,
  dropped?: ReadonlySet<string>,
  bookKind?: unknown,
  ownCovers?: ReadonlySet<string>
): EbookPayload {
  const used = new Set<string>();
  const filter = Boolean(dropped?.size);
  const rootId = payload.nodes.find(node => node.parentId === null)?.id ?? "";
  const isKept = (id: string): boolean => !filter || id === rootId || !dropped!.has(id);
  const parents = new Map(payload.nodes.map(node => [node.id, node.parentId] as const));
  const keptParent = filter
    ? bookParentOf(payload.nodes.map(node => node.id).filter(isKept), id => parents.get(id), rootId)
    : null;
  const useHtml = (html: string | undefined): void => {
    if (html) for (const match of html.matchAll(ASSET_REF)) used.add(match[1]);
  };
  const fileRefs = new Set<string>();
  const useFiles = (html: string | undefined): void => {
    if (html) for (const match of html.matchAll(FILE_REF)) fileRefs.add(match[1]);
  };
  const nodes: EbookNode[] = readingOrder(payload.nodes)
    .filter(node => isKept(node.id))
    .map(node => {
      useHtml(node.detailHtml);
      useFiles(node.detailHtml);
      if (node.cover) used.add(node.cover.asset);
      if (node.translations)
        for (const item of Object.values(node.translations)) {
          useHtml(item.detailHtml);
          useFiles(item.detailHtml);
        }
      return {
        id: node.id,
        parentId: keptParent ? keptParent(node.id) : node.parentId,
        title: node.title,
        summary: node.summary,
        ...(node.detailHtml !== undefined ? { detailHtml: node.detailHtml } : {}),
        ...(node.cover
          ? { cover: { asset: node.cover.asset, ...(ownCovers?.has(node.id) ? { own: true as const } : {}) } }
          : {}),
        ...(node.translations ? { translations: node.translations } : {}),
        ...(node.links ? { links: node.links } : {})
      };
    });
  // A file card of a dropped card does not travel; a file a kept card also shows does.
  const attachments = (payload.attachments ?? []).filter(item => !filter || fileRefs.has(item.name));
  for (const item of attachments) if (item.asset) used.add(item.asset);
  const assets: Record<string, string> = {};
  for (const name of Object.keys(payload.assets))
    if (used.has(name) || (name.endsWith(DARK_ASSET) && used.has(name.slice(0, -DARK_ASSET.length))))
      assets[name] = payload.assets[name];
  return {
    format: EBOOK_FORMAT,
    version: EBOOK_VERSION,
    title: payload.title,
    exportedAt: payload.exportedAt,
    source: payload.source,
    ...(payload.contentLanguage !== undefined ? { contentLanguage: payload.contentLanguage } : {}),
    ...(payload.languages ? { languages: payload.languages } : {}),
    ...(isStoredBookKind(bookKind) ? { bookKind } : {}),
    ...(payload.translations
      ? {
          // The words on the map outside the cards are not in a book.
          translations: Object.fromEntries(
            Object.entries(payload.translations).map(([language, { title }]) => [language, { title }])
          )
        }
      : {}),
    nodes,
    assets,
    ...(attachments.length ? { attachments: [...attachments] } : {})
  };
}

/** The book has the text itself: points that were read from it (core/points-from.ts) stay on the map. In a translation too. */
export function withoutMapPoints(book: EbookPayload, notes: ReadonlyMap<string, Note>): EbookPayload {
  const lead = <T extends { summary?: string }>(text: T): T =>
    text.summary ? { ...text, summary: summaryLead(text.summary) } : text;
  return {
    ...book,
    nodes: book.nodes.map(node => {
      const note = notes.get(node.id);
      if (!note || !pointsFromText(note)) return node;
      const translations: Record<string, ShareNodeTranslation> = {};
      for (const [language, text] of Object.entries(node.translations ?? {})) translations[language] = lead(text);
      return { ...lead(node), ...(node.translations ? { translations } : {}) };
    })
  };
}
