// The preview that opens beside a card (experiences/visual-map/hover-card.ts), for the exported page.
import type { Note } from "../../repository";
import type { SharePreviewCover } from "./share-format";
import { cleanBookForReader } from "./share-reader-clean";

/** The picture in the preview of a card: its vault path, its credit and the page it comes from. */
export interface PreviewCover {
  path: string;
  credit: string;
  source?: string;
}
/** Twice the widest a preview is drawn at the standard size: sharp on a fine screen, small in the file. */
export const PREVIEW_COVER_EDGE = 640;

export function previewMarkdown(note: Pick<Note, "preview"> | undefined, book: boolean): string {
  const text = note?.preview?.trim() ?? "";
  return book ? cleanBookForReader(text) : text;
}

/**
 * The preview without the pictures its note does not show in this file: one that its owner left out, or whose licence is unknown, must not
 * come back through the preview, and the export window only lists the pictures of the note.
 */
export function onlyPicturesOf(noteHtml: string, previewHtml: string): string {
  const sources = (html: string): string[] => [...html.matchAll(/<img\b[^>]*?\ssrc="([^"]*)"/g)].map(match => match[1]);
  const shown = new Set(sources(noteHtml));
  return previewHtml.replace(/<img\b[^>]*>/g, tag => (sources(tag).some(src => shown.has(src)) ? tag : ""));
}

/** topic id -> the picture as the file names it; the vault path stays here. */
export function previewCovers(
  names: ReadonlyMap<string, string>,
  covers: ReadonlyMap<string, PreviewCover> | undefined
): Record<string, SharePreviewCover> {
  return Object.fromEntries(
    [...names].map(([id, asset]) => {
      const { credit, source } = covers?.get(id) ?? { credit: "" };
      return [id, { asset, ...(credit ? { credit } : {}), ...(source ? { source } : {}) }];
    })
  );
}
