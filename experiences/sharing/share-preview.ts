// The preview that opens beside a card (experiences/visual-map/hover-card.ts), for the exported page.
import { unsaidSummary } from "../../core/deep-summary";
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
const ASSET = "vam-asset:";
const PICTURE = /(<img\b[^>]*?\ssrc=")([^"]*)("[^>]*>)/g;

const SUMMARY_END = "vam-summary-end";
/**
 * What a preview says, as one Markdown text, and how its rendered HTML is cut into the summary above the picture (only what the preview
 * does not say itself, as on the map) and the rest. Null when the note says no more than its card.
 */
export function previewMarkdown(
  note: Pick<Note, "preview" | "summary"> | undefined,
  book: boolean
): { text: string; split(html: string): string } | null {
  const clean = (text: string): string => (book ? cleanBookForReader(text) : text).trim();
  const preview = clean(note?.preview ?? "");
  const summary = clean(unsaidSummary(note?.summary ?? "", note?.preview ?? ""));
  if (!preview && !summary) return null;
  if (!summary) return { text: preview, split: html => html };
  return {
    text: `${summary}\n\n${SUMMARY_END}\n\n${preview}`,
    split: html => {
      const [above, ...rest] = html.split(new RegExp(`<p[^>]*>${SUMMARY_END}</p>`));
      return `<div class="vam-hover-summary">${above}</div>${rest.join("")}`;
    }
  };
}

/**
 * The preview without the pictures its note does not show in this file: one that its owner left out, or whose licence is unknown, must not
 * come back through the preview, and the export window only lists the pictures of the note. `fileOf`: asset name -> the file it stands for.
 */
export function onlyPicturesOf(noteHtml: string, previewHtml: string, fileOf: (name: string) => string): string {
  const key = (src: string): string => (src.startsWith(ASSET) ? fileOf(src.slice(ASSET.length)) : src);
  const shown = new Map([...noteHtml.matchAll(PICTURE)].map(match => [key(match[2]), match[2]]));
  // The preview then names the picture as the note does: the file carries it once.
  return previewHtml.replace(PICTURE, (_tag, before: string, src: string, after: string) => {
    const known = shown.get(key(src));
    return known ? `${before}${known}${after}` : "";
  });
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
